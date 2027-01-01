import { bytes, day, encode, minute } from "./keys.ts";
import { prefix } from "./sender.ts";

const perHour = 5,
  perDay = 50;
const second = minute / 60;
/** After this long the mail service has not accepted a mail, whatever it does later. */
export const patience = 5 * second;
const pause = second / 4;
// The runtime ends leftover work 30 seconds after the answer, without a word to this one. Until then the mail
// can still go, so its record has to outlast it: the answer's own wait, those 30 seconds and one to spare.
const abandoned = patience + 31 * second;

const rest = (time: number) => new Promise<void>((resolve) => setTimeout(resolve, time));

type Sending = { at: number; from: string; what: string; sent: boolean };

/**
 * The form's limits, kept in memory and never stored: each running copy of the Worker counts on its own.
 * It holds digests under its own random key, so it keeps neither an address nor a message.
 */
export class Post {
  private sendings: Sending[] = [];
  private secret?: Uint8Array<ArrayBuffer>;
  private readonly now: () => number;
  constructor(now = Date.now) {
    this.now = now;
  }

  private async tag(text: string) {
    // The runtime gives no random values before the first request.
    this.secret ??= crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey("raw", this.secret, { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
    ]);
    return encode(await crypto.subtle.sign("HMAC", key, bytes(text)));
  }

  /**
   * Whether the message reached the mail service in time. Only accepted and open sendings count, so a failure
   * uses up nobody's share. A repeated id with the same words never sends a second mail.
   */
  async send(
    message: { address: string; id: string; words: string },
    deliver: () => Promise<void>,
    later: (work: Promise<unknown>) => void,
  ) {
    const from = await this.tag(`from/${prefix(message.address)}`);
    const what = await this.tag(`what/${message.id}/${message.words}`);
    // No await between reading the counts and adding to them.
    const now = this.now();
    this.sendings = this.sendings.filter(({ at, sent }) => now - at < (sent ? day : abandoned));
    const earlier = this.sendings.find((sending) => sending.what === what);
    if (!earlier) {
      const own = this.sendings.filter((sending) => sending.from === from && now - sending.at < 60 * minute);
      if (this.sendings.length >= perDay || own.length >= perHour) return false;
      const sending = { at: now, from, what, sent: false };
      this.sendings.push(sending);
      const work = Promise.resolve()
        .then(deliver)
        .then(
          () => void (sending.sent = true),
          () => void (this.sendings = this.sendings.filter((other) => other !== sending)),
        );
      later(work);
      await Promise.race([work, rest(patience)]);
      return sending.sent;
    }
    // A request may not wait on work that another one started, so it looks at the record instead.
    for (let waited = 0; waited < patience && !earlier.sent; waited += pause) {
      if (!this.sendings.includes(earlier)) return false;
      await rest(pause);
    }
    return earlier.sent;
  }
}
