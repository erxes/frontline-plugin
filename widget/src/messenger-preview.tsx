// The messenger settings page's preview: the messenger's own launcher and panel in a frame of
// their own, drawn from the settings the page posts. Its `?key=` names the messenger, whose inbox
// what the member writes in it reaches. Websites never load it.
import { render } from 'preact';
import { messengerApi } from './messenger/api.ts';
import styles from './messenger/messenger.css?inline';
import { Preview } from './messenger/preview/Preview.tsx';
import { mount } from './shared/mount.ts';

const script = new URL(import.meta.url);
const key = script.searchParams.get('key');

if (key) {
  const host = document.createElement('div');

  document.body.append(host);
  render(
    <Preview api={messengerApi(new URL('../api/public/messenger/', script), key)} />,
    mount(host, styles),
  );
}
