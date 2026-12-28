/** A header's value in lower case, or '' for one the mail lacks or mailparser parsed into parts. */
const headerOf = (headers: Map<string, unknown>, name: string) => {
  const value = headers.get(name);

  return typeof value === 'string' ? value.trim().toLowerCase() : '';
};

/**
 * Whether a program answered or sent the mail by itself: an out-of-office reply, a bulk mail. It
 * opens no ticket and lands on none, so two auto-replies can't answer each other.
 */
export const autoReply = (headers: Map<string, unknown>) => {
  const submitted = headerOf(headers, 'auto-submitted');

  return (
    (submitted !== '' && submitted !== 'no') ||
    ['bulk', 'junk', 'auto_reply'].includes(headerOf(headers, 'precedence')) ||
    ['x-autoreply', 'x-autorespond', 'x-autoresponder'].some((name) => headers.has(name))
  );
};

/**
 * Whether an AI agent leaves the mail alone: an auto-reply, or a mailing list's. A list may be the
 * team's own group address forwarding a customer's mail, which still opens a ticket. mailparser
 * keeps `List-Id`, `List-Unsubscribe` and the other list headers together as `list`.
 */
export const automated = (headers: Map<string, unknown>) =>
  autoReply(headers) || headerOf(headers, 'precedence') === 'list' || headers.has('list');
