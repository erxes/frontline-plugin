import type { PluginAssistantSkill } from '@erxes/core-contract';
import type { z } from 'zod';

type Skill = z.input<typeof PluginAssistantSkill>;

export const ASSISTANT_SKILLS = [
  {
    name: 'reports',
    description:
      'Count and time conversations, tickets, calls or Facebook and Instagram activity over a period',
    instructions: `1. Settle the period first. Ask when the member gives none. A report covers at most 366 days.
2. Send \`from\` and \`to\` as ISO date-times with the member's UTC offset, and \`timeZone\` as their IANA name (\`Asia/Ulaanbaatar\`). \`to\` is exclusive: October is \`2026-10-01T00:00:00+08:00\` to \`2026-11-01T00:00:00+08:00\`. A bare date is UTC midnight.
3. Pick the report:
   - conversations started, resolved, reply and resolution times, sources, tags, members: \`frontline:reports.conversations\`
   - tickets created and resolved, by status, priority, tag, assignee and SLA: \`frontline:reports.tickets\`; by a custom field's values: \`frontline:reports.ticketProperties\` with its \`fieldId\`. Status ids get their names from \`frontline:pipelines.choices\`
   - calls: \`frontline:reports.calls\`
   - Facebook and Instagram messages, comments and top posts: \`frontline:reports.meta\`
4. Times come back in seconds: say them as minutes or hours. Counts cover only the channels the member sees.`,
  },
  {
    name: 'file-ticket',
    description: 'Create a ticket in the right channel, pipeline and status, or move one along',
    instructions: `1. \`frontline:pipelines.choices\` lists every pipeline the member sees and its statuses, with \`canEdit\` and \`canMove\`. Match the member's words to one pipeline; ask when two fit.
2. Leave \`statusId\` out to file in the pipeline's first status, or pick one of that pipeline's statuses.
3. \`frontline:tickets.create\` with \`pipelineId\` and \`name\`. Add \`customerId\` or \`conversationId\` when the ticket comes from a customer or a conversation, and \`assigneeId\` (a team member's user id) only when the member names one. Assignees are notified.
4. A refusal for a required custom field names the field: ask the member for its value and send it in \`propertiesData\`.
5. To find a ticket, \`frontline:tickets.list\` with \`search\` (name or number). To move one, \`frontline:tickets.update\` with its \`id\` and the new \`statusId\`.`,
  },
  {
    name: 'answer-conversation',
    description:
      'Find a customer conversation in the inbox, reply or note, then assign or resolve it',
    instructions: `1. \`frontline:conversations.list\` with \`search\` (message text, or the customer's name, email or phone). Resolved conversations show only when the filter asks for a status.
2. Read the thread with \`frontline:conversations.messages.list\` before you write.
3. A reply goes to the customer the moment it is sent. Show the member the text and wait for their OK. A note for colleagues is \`internal: true\`, which the customer never sees.
4. Send with \`frontline:conversations.messages.create\` (\`conversationId\`, \`content\`). The channel's saved replies are in \`frontline:responseTemplates.list\`.
5. \`frontline:conversations.assign\` hands conversations to a member (\`assigneeId\`, or null to unassign). \`frontline:conversations.setStatus\` sets \`new\`, \`open\` or \`resolved\`.`,
  },
  {
    name: 'agents',
    description:
      'Review or rewrite the instructions of an existing customer agent against its knowledge base',
    instructions: `1. Find the agent with \`frontline:agents.list\`, then read its \`instructions\` and attached topics and articles in \`knowledge\` with \`frontline:agents.get\`.
2. Before adding or changing any fact (prices, courses, links, hours, contacts), search each attached \`topicId\` with \`frontline:knowledgebase.articles.search\`. Read the matching articles and each directly attached \`articleId\` with \`frontline:knowledgebase.articles.get\`. Topic names alone tell you nothing about the facts.
3. Keep facts the articles cover out of the instructions, and prices, stock, orders and bookings a connected portal (\`portalId\`) serves out of both. Where the instructions and an article disagree, or two articles do, show the member both versions with their titles or dates and ask which holds. Write nothing on that point until they answer, then correct the article with \`frontline:knowledgebase.articles.update\`: a published one changes for customers at once.
4. Show the member the old and new text of each change. Save with \`frontline:agents.update\` only with their OK: customers get the new instructions at once.
5. Ask a real customer question on each changed point with \`frontline:agents.try\` (\`id\`, \`text\`, \`restart: true\`) and report the answers.
6. Repeat every step for each agent.`,
  },
  {
    name: 'knowledge-base',
    description:
      'Write a knowledge base article under the right topic and category, as a draft or published',
    instructions: `1. Articles sit in a category, and categories in a topic. \`frontline:knowledgebase.topics.list\`, then \`frontline:knowledgebase.categories.list\` for that topic. Create a topic or category only when the member asks.
2. \`frontline:knowledgebase.articles.list\` for the topic with \`search\` first, drafts included, so you update an article that already covers it rather than writing a second one.
3. \`frontline:knowledgebase.articles.create\` with \`categoryId\` and \`title\`. It starts as a draft. \`status: 'publish'\` shows it in help centers now, and \`'scheduled'\` with \`scheduledAt\` shows it later. Publish only when the member says so.`,
  },
  {
    name: 'reply-to-comment',
    description:
      'Answer a Facebook or Instagram comment in private, in public, or both, knowing its post',
    instructions: `1. Read the comment with \`frontline:conversations.messages.list\`, and its post with \`frontline:integrations.meta.posts.get\`.
2. Each comment takes one private reply, within 7 days. Show the member the text and wait for their OK.
3. Send it with \`frontline:integrations.meta.privateReply\` (\`conversationId\`, \`commentId\`, \`message\`).
4. Only when it answers \`sent: true\` may a public reply say the customer has a message. Post that with \`frontline:conversations.messages.create\` and the comment's message id as \`replyToId\`.
5. When \`sent\` is false, tell the member why from \`code\` and \`error\`, do not try again on \`already_sent\` or \`uncertain\`, and offer a public reply that asks the customer to message the page and never says a message was sent.`,
  },
  {
    name: 'build-agent-from-chats',
    description:
      "Build a customer AI agent from a channel's past conversations, test it on real questions, then assign it",
    instructions: `1. Ask which integration the agent will answer. \`frontline:integrations.list\` gives its id.
2. Sample 30 to 50 recent resolved conversations: \`frontline:conversations.list\` with a \`filter\` on \`subject.integrationId\` and \`subject.status\` = \`resolved\`, then \`frontline:conversations.messages.list\` (\`conversationId\`) for each. Skip internal notes and Meta system rows such as "X replied to an ad", "Customer has joined" or "Bot Message". Merge the customer's messages sent in a burst before the first reply into one question. In Code Mode, loop over them in one program and return only the customer's questions and the team's replies.
3. Sort what you learn three ways:
   - Prices, stock, orders and bookings change daily. Never copy them into instructions or articles. Ask which portal sells them and set the agent's \`portalId\`, so it reads them live.
   - Stable policies (delivery, returns, hours, warranty) go into knowledge base articles. \`frontline:knowledgebase.articles.list\` with \`search\` first, then \`frontline:knowledgebase.articles.create\`, which saves a draft. Never turn a staff member's personal phone number or a one-off reply nobody confirmed into policy: ask the member first.
   - Tone, greeting, language, what never to promise and when to hand off to a person go into the instructions. Mongolian typed in Latin letters ("sain bnu", "une hed we") is Mongolian: tell the agent to answer in the customer's language and never default to English.
4. Where older and newer chats disagree, such as a changed delivery fee, show the member both replies with their dates and ask which holds. Check the articles already attached the same way, such as two price tables that disagree, and show both with their titles or dates. Write nothing on that point until they answer.
5. Show the member the drafts. The agent reads only published articles, so publish each only with their OK (\`frontline:knowledgebase.articles.update\`, \`status: 'publish'\`).
6. \`frontline:agents.create\` with \`name\`, \`instructions\` and \`portalId\`, or \`frontline:agents.update\` for an existing one. \`frontline:agents.attach\` adds each article (\`articleId\`) or knowledge base (\`topicId\`).
7. Test with 5 to 10 real customer questions from the sample, chosen to cover each policy and a hand-off. Ask each with \`frontline:agents.try\` (\`id\`, \`text\`, \`restart: true\`). Compare the answer with the team's reply: report pass or fail per question, with the \`calls\` it made. Fix the instructions or articles and ask again.
8. Only once the member is satisfied, offer to assign it: \`frontline:integrations.reviewAgent\` (\`id\`, \`agentId\`), show them the sources, then \`frontline:integrations.setAgent\` with its \`reviewed\`.`,
  },
] satisfies Skill[];
