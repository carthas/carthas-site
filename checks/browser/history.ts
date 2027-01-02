const messages = document.querySelector<HTMLElement>('[data-element="contact.messages"]')!;
messages.addEventListener(
  "scrollend",
  () => {
    messages.dataset.scrollEnd = String(messages.scrollTop);
  },
  { once: true },
);
