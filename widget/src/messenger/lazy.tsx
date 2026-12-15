import { useEffect, useState } from 'preact/hooks';
import { useText } from '../shared/text.ts';

/** In place of a page or list that is still on its way. */
export const Loading = ({ retry, message }: { retry?: () => void; message?: string }) => {
  const { t } = useText();

  if (retry)
    return (
      <p class="fl-retry" role="alert">
        <span class="fl-error">{message ?? t('Something went wrong')}</span>
        <button type="button" class="fl-link" onClick={retry}>
          {t('Try again')}
        </button>
      </p>
    );

  return (
    <p class="fl-loading" role="status">
      {t('Loading…')}
    </p>
  );
};

/** A component in its own chunk, fetched the first time it is `wanted`, then kept. */
export const useLazy = <T,>(wanted: boolean, load: () => Promise<T>) => {
  const [loaded, setLoaded] = useState<T | null | false>(null);

  useEffect(() => {
    if (!wanted || loaded !== null) return;

    void load().then(
      (component) => setLoaded(() => component),
      () => setLoaded(false),
    );
  }, [wanted, loaded, load]);

  return loaded === false ? ([null, () => setLoaded(null)] as const) : ([loaded] as const);
};

const loadComposer = () => import('./compose/Composer.tsx');

/** The visitor and the settings preview need the input controls only inside a conversation. */
export const useComposer = () => useLazy(true, loadComposer);
