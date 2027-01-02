import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { link, siteOrigin } from "../site/link.ts";
import { review } from "./templates.ts";
import words from "../site/data/generated/en.json" with { type: "json" };

const label = words["common.menu-work"];

test("AC-app-78 and AC-app-01: no site template writes words, trusts markup or skips an address check", async () => {
  const paths = globSync("site/**/*.astro");
  assert(paths.includes("site/layouts/Page.astro"));
  for (const path of paths) assert.deepEqual(await review(path, readFileSync(path, "utf8")), [], path);
});

test("AC-app-78 and AC-app-79: each unsafe template is refused for its own reason", async () => {
  const path = "site/components/TextLink.astro";
  const front = '---\nimport { link } from "../link.ts";\n---\n';
  const cases: [string, string[]][] = [
    [`<p>${label}</p>`, ["words"]],
    [`<p>{"${label}"}</p>`, ["words"]],
    [`<p>{muted ? value : "${label}"}</p>`, ["words"]],
    [`<p>{items.map(item => \`${label} \${item}\`)}</p>`, ["words"]],
    [`<>{value || "${label}"}</>`, ["words"]],
    [`<a aria-label="${label}"></a>`, ["words"]],
    [`<a title={value + "${label}"}></a>`, ["words"]],
    ['<a href="/work/"></a>', ["unchecked href"]],
    ["<a href={value}></a>", ["unchecked href"]],
    ["<a {href}></a>", ["unchecked href"]],
    ["<a href={`/work/${value}/`}></a>", ["unchecked href"]],
    ["<form action={value}></form>", ["unchecked action"]],
    ["<img src={value} alt={value}>", ["unchecked src"]],
    ["<img src={link(value)}>", ["image alternative"]],
    ['<img src={link(value)} alt=" ">', ["image alternative"]],
    ['<meta property="og:image" content={value}>', ["unchecked content"]],
    ['<meta property="og:url" content={value}>', ["unchecked content"]],
    ['<meta name="twitter:image" content={value}>', ["unchecked content"]],
    ["<a {...value}></a>", ["spread attributes"]],
    ["<a onclick={value}></a>", ["attribute onclick"]],
    ["<a style={value}></a>", ["attribute style"]],
    ["<p set:html={value} />", ["directive set:html"]],
    ["<Fragment set:html={value} />", ["directive set:html"]],
    ["<ThemeSwitch client:load />", ["directive client:load"]],
    ["<script></script>", ["bundled script", "element script"]],
    ["<style></style>", ["bundled style", "element style"]],
    ["<iframe></iframe>", ["element iframe"]],
  ];
  for (const [markup, expected] of cases) assert.deepEqual(await review(path, front + markup), expected, markup);
  const local = "---\nconst link = (value: string) => value;\n---\n<a href={link(value)}></a>";
  assert.deepEqual(await review(path, local), ["unchecked link function"]);
  assert.deepEqual(await review("site/layouts/Page.astro", "<script set:html={value} />"), ["bundled script"]);
  assert.deepEqual(await review(path, `${front}<a href={link(value)}>{value}{" "}</a>`), []);
});

test("AC-app-78: no address outside the approved kinds passes, for every order of up to five pieces", () => {
  // Pieces that change how a browser reads an address: slashes, schemes, and the blanks it drops or trims.
  const pieces = [
    "/", "\\", ":", "#", "?", "x", "https:", "http:", "HTTPS:", "mailto:", "javascript:", "data:", "\t", "\n", " ", "\0",
  ];
  let tried = 0;
  let passed = 0;
  function check(value: string) {
    tried++;
    try { link(value); } catch { return; }
    passed++;
    // The browser's own reading decides where the link really goes.
    const target = new URL(value, siteOrigin + "/work/");
    if (/^[/#]/.test(value)) assert.equal(target.origin, siteOrigin, JSON.stringify(value));
    else assert(["https:", "mailto:"].includes(target.protocol), JSON.stringify(value));
  }
  function extend(value: string, left: number) {
    check(value);
    if (left) for (const piece of pieces) extend(value + piece, left - 1);
  }
  extend("", 5);
  assert.equal(tried, 1_118_481);
  assert(passed > 0);
  for (const value of ["/", "/work/", "#home.headline", "https://carthas.com/a", "mailto:a@example.com"]) {
    assert.equal(link(value), value);
  }
  for (const value of ["", "work", "//carthas.com/", "/\\work", "http://carthas.com/", "javascript:", "data:", "/work/\n"]) {
    assert.throws(() => link(value), JSON.stringify(value));
  }
});
