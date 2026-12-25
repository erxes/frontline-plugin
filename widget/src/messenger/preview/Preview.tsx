import {
  PREVIEW_MESSAGE,
  PREVIEW_READY,
  type PreviewMessage,
  visitorView,
} from '@frontline/api/messenger/view';
import { webLink } from '@frontline/api/messenger/links';
import { useEffect, useState } from 'preact/hooks';
import type { Identity, Message, MessengerApi, Settings } from '../api.ts';
import { Home } from '../Home.tsx';
import { hasLauncher, Shell } from '../Messenger.tsx';
import { Bar, BotMenu, TeamNote } from '../Thread.tsx';
import { Loading, useComposer } from '../lazy.tsx';

const isPreview = (data: unknown): data is PreviewMessage =>
  typeof data === 'object' && data !== null && 'type' in data && data.type === PREVIEW_MESSAGE;

/** The settings the page last posted, as a visitor would see them now. */
const usePosted = () => {
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    const take = (event: MessageEvent) => {
      if (event.source !== window.parent || !isPreview(event.data)) return;

      const { name, config, supporters } = event.data;

      // A link half typed in the form isn't a URL yet, and the home page reads its host.
      const links = config.links.filter(webLink);

      setSettings(
        visitorView(
          {
            ...config,
            links,
            name,
            websiteApps: config.websiteApps.filter((app) => webLink(app.url)),
          },
          supporters,
          new Date(),
        ),
      );
    };

    window.addEventListener('message', take);
    window.parent.postMessage({ type: PREVIEW_READY }, '*');

    return () => window.removeEventListener('message', take);
  }, []);

  return settings;
};

/**
 * A new conversation as it opens: the welcome, the bot's greeting and menu, and the composer, or
 * the contact form a messenger that asks for one shows first. It follows the order `Thread` draws
 * them in; a change to one is a change to both. What the member writes reaches the inbox as a
 * visitor's conversation, and the answers so far show under it.
 */
const NewConversation = ({
  api,
  settings,
  onBack,
}: {
  api: MessengerApi;
  settings: Settings;
  onBack: () => void;
}) => {
  const [form, retry] = useComposer();
  const [token, setToken] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);

  // As on a website, the visitor is online while the stream is open, and a member's answer in
  // the inbox shows here as it comes.
  useEffect(() => {
    if (!token) return;

    const stream = api.stream(token);

    stream.addEventListener('changed', () => {
      if (conversationId)
        void api
          .messages(token, conversationId)
          .then((page) => setMessages(page.items.toReversed()));
    });

    return () => stream.close();
  }, [api, token, conversationId]);

  if (!form) return <Loading retry={retry} />;

  /** The visitor's token: a new visitor on the first message, or as who they typed. */
  const visitor = async (identity?: Identity) => {
    if (token && !identity) return token;

    const connected = await api.connect(token, identity);

    setToken(connected.token);

    return connected.token;
  };

  const send = async (content: string) => {
    const as = await visitor();
    const sent = await api.send(as, { conversationId: conversationId ?? undefined, content });
    const page = await api.messages(as, sent.conversationId);

    setConversationId(sent.conversationId);
    setMessages(page.items.toReversed());
  };

  return (
    <div class="fl-thread">
      <Bar settings={settings} onBack={onBack} />
      <div class="fl-scroll fl-messages">
        {settings.welcome && <TeamNote>{settings.welcome}</TeamNote>}
        {settings.botGreeting && <TeamNote>{settings.botGreeting}</TeamNote>}
        {settings.botMenu.length > 0 && (
          <BotMenu settings={settings} onPick={(text) => void send(text)} onPerson={null} />
        )}
        {!settings.isOnline && settings.away && <TeamNote>{settings.away}</TeamNote>}
        {messages.map((message) => (
          <div key={message.id} class={message.fromVisitor ? 'fl-message fl-mine' : 'fl-message'}>
            <div class="fl-bubble">{message.content}</div>
          </div>
        ))}
      </div>
      {settings.requireAuth && !token ? (
        <form.Identify onSubmit={async (identity) => void (await visitor(identity))} />
      ) : (
        <form.Composer
          onSend={(content) => send(content)}
          onUpload={(file) => visitor().then((as) => api.upload(as, file))}
          onTyping={() => undefined}
        />
      )}
    </div>
  );
};

/**
 * The messenger as the settings page previews it, in an iframe: the real launcher and panel,
 * drawn from the settings the page posts, opened on the home page. A conversation started in it
 * reaches the messenger's inbox.
 */
export const Preview = ({ api }: { api: MessengerApi }) => {
  const settings = usePosted();
  const [open, setOpen] = useState(true);
  const [thread, setThread] = useState(false);

  if (!settings) return null;

  return (
    // With no launcher to open it again, the panel stays open.
    <Shell settings={settings} shown={open || !hasLauncher(settings)} unread={0} onOpen={setOpen}>
      {thread ? (
        <NewConversation api={api} settings={settings} onBack={() => setThread(false)} />
      ) : (
        <Home
          settings={settings}
          conversations={[]}
          onOpen={() => setThread(true)}
          onAsk={async () => setThread(true)}
          onTab={() => undefined}
        />
      )}
    </Shell>
  );
};
