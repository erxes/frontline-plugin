import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'erxes-ui';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orpc } from '~/orpc.ts';
import { prepareSignup, signUp } from './embeddedSignup.ts';
import { localOrigin, popupSignup, SignupWindowError } from './signupPopup.ts';

const api = orpc.integrations.whatsapp;

const discard = (id: string) =>
  api.cancel.call({ id }).catch((error: unknown) => {
    if (error instanceof Error) toast({ variant: 'destructive', title: error.message });
  });

/** Where signup runs: in a popup at the signup site, or here, or on another site to open. */
const signupSites = (config: Awaited<ReturnType<typeof api.config.call>> | undefined) => {
  const site = config?.signupOrigin === location.origin ? undefined : config?.signupOrigin;
  const insecure = location.protocol === 'http:';
  const popup = insecure ? location.origin === localOrigin : config?.signupWindow;

  return { popupSite: popup ? site : undefined, secureSite: insecure && !popup ? site : undefined };
};

/** Ends the attempt in flight, so only the newest one can finish. */
const restart = (session: RefObject<AbortController | null>) => {
  session.current?.abort();
  const controller = new AbortController();
  session.current = controller;

  return controller;
};

const useSignupText = () => {
  const { t } = useTranslation('frontline');

  return {
    title: t('kind-whatsapp', 'WhatsApp Business'),
    description: t(
      'wa-setup',
      'Choose your WhatsApp Business Account and phone number in Meta’s signup window.',
    ),
    loading: t('wa-loading', 'Loading Meta signup…'),
    open: t('wa-continue', 'Continue with Meta'),
    reopen: t('wa-reopen', 'Open Meta again'),
    help: t(
      'wa-window-help',
      'Finish signup in the Meta window. If it did not open, allow pop-ups for this site and select Open Meta again.',
    ),
    cancelled: t('wa-cancelled', 'Signup was cancelled or incomplete. Start again.'),
    blocked: t(
      'wa-blocked',
      'Your browser blocked the signup window. Allow pop-ups for this site and try again.',
    ),
    unavailable: t(
      'wa-unavailable',
      'Could not load secure signup. Check the HTTPS site and allow scripts from connect.facebook.net, then try again.',
    ),
    failed: t('wa-sdk', 'Could not load Meta signup. Try again.'),
  };
};

export const useSignup = () => {
  const copy = useSignupText();
  const session = useRef<AbortController | null>(null);
  const pendingId = useRef<string | null>(null);
  const config = useQuery({ ...api.config.queryOptions({ input: {} }), retry: false });

  const { popupSite, secureSite } = signupSites(config.data);

  const sdk = useQuery({
    queryKey: ['frontline', 'whatsapp-sdk', config.data?.appId, config.data?.graphVersion],
    enabled: Boolean(config.data) && !popupSite && !secureSite,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => config.data && prepareSignup(config.data),
  });

  const [phase, setPhase] = useState<
    'idle' | 'waiting' | 'cancelled' | SignupWindowError['reason']
  >('idle');

  const finish = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async (
      result: Awaited<ReturnType<typeof signUp>> | Parameters<typeof api.withToken.call>[0],
    ) => {
      const pending = await ('token' in result
        ? api.withToken.call(result)
        : api.finish.call(result));

      if (session.current?.signal.aborted) {
        await discard(pending.id);

        return;
      }

      pendingId.current = pending.id;

      const picked = 'token' in result ? undefined : result.phoneNumberId;

      return { pending, selected: picked ?? pending.phones[0]?.id };
    },
  });

  // FB.login must run in the click handler while the browser still allows a popup.
  const open = async () => {
    if (!config.data || finish.isPending) return;

    const controller = restart(session);
    setPhase('waiting');
    finish.reset();

    const request = popupSite
      ? popupSignup(popupSite, config.data, copy, controller.signal)
      : sdk.data && signUp(sdk.data, config.data.configId, controller.signal);

    const result = await request?.catch((error: unknown) =>
      error instanceof SignupWindowError ? error.reason : null,
    );

    if (controller.signal.aborted) return;

    if (!result || typeof result === 'string') {
      setPhase(result ?? 'cancelled');

      return;
    }

    setPhase('idle');
    finish.mutate(result);
  };

  const submitToken = (input: Parameters<typeof api.withToken.call>[0]) => {
    restart(session);
    setPhase('idle');
    finish.mutate(input);
  };

  useEffect(
    () => () => {
      session.current?.abort();

      if (pendingId.current) void discard(pendingId.current);
    },
    [],
  );

  const problem = phase === 'idle' || phase === 'waiting' ? undefined : copy[phase];

  return {
    open,
    submitToken,
    copy,
    secureSite,
    popup: Boolean(popupSite),
    finish,
    ready: Boolean(popupSite || sdk.data),
    waiting: phase === 'waiting',
    error: config.error?.message ?? (sdk.error ? copy.failed : problem) ?? finish.error?.message,
  };
};
