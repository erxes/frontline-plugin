import type { InferClientOutputs } from '@orpc/client';
import type { Client } from '@frontline/api';
import type { PhoneState } from '@frontline/desktop';
import { toast, useConfirm } from 'erxes-ui';
import { UA, URI, WebSocketInterface } from 'jssip';
import { getI18n, useTranslation } from 'react-i18next';
import type { IceCandidateEvent, RTCSession } from 'jssip/lib/RTCSession';
import type { RTCSessionEvent } from 'jssip/lib/UA';
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useIceServers } from '@/calls/queries.ts';
import { type Microphone, openMicrophone, prepareMicrophone } from './microphone.ts';

export type Line = InferClientOutputs<Client>['calls']['phone']['lines'][number];

/** Signing in to the PBX, signed in and taking calls, or cut off from it. */
export type PhoneStatus = PhoneState['status'];

/** The call the phone is on: ringing until either side answers, then talking. */
export type PhoneCall = {
  session: RTCSession;
  number: string;
  direction: 'incoming' | 'outgoing';
  talking: boolean;
  since: Date | null;
  muted: boolean;
  held: boolean;
};

/** Says the browser gave the phone no microphone, so the call can't be taken or made. */
const noMicrophone = () => {
  toast({
    variant: 'destructive',
    title: getI18n().t('phone-no-microphone', {
      ns: 'frontline',
      defaultValue: 'The browser gave the phone no microphone',
    }),
  });
};

/** Closes the call's microphone, and its noise filter, once the call ends either way. */
const closeOnEnd = (session: RTCSession, microphone: Microphone) => {
  session.on('ended', microphone.close);
  session.on('failed', microphone.close);
};

/** The remote side's audio, as soon as the peer connection carries it. */
const playRemote = (session: RTCSession, audio: RefObject<HTMLAudioElement | null>) => {
  const listen = (connection: RTCPeerConnection) =>
    connection.addEventListener('track', ({ streams }) => {
      const [stream] = streams;

      if (audio.current && stream) {
        audio.current.srcObject = stream;
        void audio.current.play().catch(() => undefined);
      }
    });

  // An outgoing call has its connection already; an incoming one makes it on answer.
  if (session.connection) listen(session.connection);
  else session.on('peerconnection', ({ peerconnection }) => listen(peerconnection));
};

/** How long after the last ICE candidate the offer or answer leaves without a relay one. */
const ICE_SETTLE_MS = 1000;

/**
 * Sends the session's offer or answer without waiting for ICE gathering to finish on its own: at
 * once on a relay (TURN) candidate, else a second after the last candidate. A Windows host with
 * VPN or Hyper-V `vEthernet` adapters otherwise waits 40–50 seconds on interfaces that never
 * answer STUN, ringing on after Answer, as the old plugin's softphone did (erxes 5c454420).
 */
const sendOnceGathered = (session: RTCSession) => {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => clearTimeout(timer);

  session.on('icecandidate', ({ candidate, ready }: IceCandidateEvent) => {
    stop();

    if (candidate.type === 'relay') ready();
    else timer = setTimeout(ready, ICE_SETTLE_MS);
  });
  session.on('ended', stop);
  session.on('failed', stop);
};

/** Shows `session` as the phone's call until it ends; `busy` holds while it lasts. */
const follow = (
  session: RTCSession,
  setCall: Dispatch<SetStateAction<PhoneCall | null>>,
  onNew: () => void,
  audio: RefObject<HTMLAudioElement | null>,
  busy: RefObject<boolean>,
) => {
  const { direction }: { direction: PhoneCall['direction'] } = session;

  const update = (patch: Partial<PhoneCall>) =>
    setCall((current) => (current?.session === session ? { ...current, ...patch } : current));

  const end = () => {
    busy.current = false;
    setCall((current) => (current?.session === session ? null : current));
  };

  busy.current = true;
  onNew();
  setCall({
    session,
    number: session.remote_identity.uri.user,
    direction,
    talking: false,
    since: null,
    muted: false,
    held: false,
  });
  playRemote(session, audio);
  sendOnceGathered(session);

  if (direction === 'incoming') prepareMicrophone();
  session.on('confirmed', () => update({ talking: true, since: new Date() }));
  session.on('ended', end);
  session.on('failed', (event) => {
    const { cause, originator }: { cause: string; originator: string } = event;

    end();

    // A call the member made says why it went nowhere: busy, unavailable, rejected.
    if (direction === 'outgoing' && originator !== 'local') toast({ title: cause });
  });
};

const sipAddress = (line: Line) => `sip:${line.extension}@${new URL(line.webSocketUrl).hostname}`;

/**
 * Whether the line makes a SIP address. One that doesn't (an email saved as the extension) would
 * make JsSIP throw and take every page of the plugin down, so its phone just stays offline.
 */
const signsIn = (line: Line) => URI.parse(sipAddress(line)) !== undefined;

/** Leaving or reloading the page ends the call, so the browser, or the desktop app, asks first. */
const useAskBeforeLeaving = (onCall: boolean) => {
  useEffect(() => {
    if (!onCall) return;

    const hold = (event: BeforeUnloadEvent) => event.preventDefault();

    window.addEventListener('beforeunload', hold);

    return () => window.removeEventListener('beforeunload', hold);
  }, [onCall]);
};

const useDial = (
  line: Line,
  agent: RefObject<UA | null>,
  busy: RefObject<boolean>,
  pcConfig: () => RTCConfiguration,
) => {
  const { t } = useTranslation('frontline');
  const { confirm } = useConfirm();

  const host = new URL(line.webSocketUrl).hostname;

  /** Places the call with the noise-filtered microphone, if the phone is still free for it. */
  const place = async (ua: UA, number: string) => {
    const free = () => !busy.current && agent.current === ua && ua.isRegistered();

    if (!free()) return;

    const microphone = await openMicrophone().catch(noMicrophone);

    if (!microphone) return;

    // Another call may have come in while the browser opened the microphone.
    if (!free()) {
      microphone.close();

      return;
    }

    closeOnEnd(
      ua.call(`sip:${number}@${host}`, { mediaStream: microphone.stream, pcConfig: pcConfig() }),
      microphone,
    );
  };

  return (raw: string) => {
    const number = raw.replace(/[\s().-]/g, '');
    const ua = agent.current;

    if (busy.current || !ua?.isRegistered() || !/^\+?[*#\d]+$/.test(number)) return;
    void confirm({
      message: t('confirm-line', 'Call {{number}} from {{name}}, ext. {{extension}}?', {
        number,
        name: line.name,
        extension: line.extension,
      }),
      options: { okLabel: t('call', 'Call') },
    }).then(() => place(ua, number));
  };
};

/**
 * Answers the ringing call with the noise-filtered microphone. A second Answer (a double click, or
 * the desktop app too) while the microphone opens does nothing, and a call the caller ended
 * meanwhile closes it again.
 */
const useAnswer = (call: PhoneCall | null, pcConfig: () => RTCConfiguration) => {
  const answering = useRef(false);

  const take = async (session: RTCSession) => {
    const microphone = await openMicrophone().catch(noMicrophone);

    if (!microphone) return;

    if (!session.isInProgress()) {
      microphone.close();

      return;
    }

    closeOnEnd(session, microphone);
    session.answer({ mediaStream: microphone.stream, pcConfig: pcConfig() });
  };

  return () => {
    const session = call?.session;

    if (!session?.isInProgress() || answering.current) return;

    answering.current = true;
    void take(session).finally(() => {
      answering.current = false;
    });
  };
};

/**
 * A SIP phone signed in to the line's PBX over WebRTC (JsSIP), for as long as it is mounted. It
 * takes one call at a time: a second incoming call gets busy. Each call goes through the TURN
 * servers held when it is dialled or answered; renewing them leaves the sign-in alone.
 */
export const useSip = (line: Line, audio: RefObject<HTMLAudioElement | null>) => {
  const [status, setStatus] = useState<PhoneStatus>('connecting');

  const [call, setCall] = useState<PhoneCall | null>(null);
  // How many calls the phone has had: what belongs to one call is kept under its number.
  const [callCount, setCallCount] = useState(0);
  const agent = useRef<UA | null>(null);
  const busy = useRef(false);
  const iceServers = useIceServers();
  const pcConfig = () => ({ iceServers: iceServers() });
  const address = signsIn(line) ? sipAddress(line) : null;

  useEffect(() => {
    if (!address) return;

    const ua = new UA({
      sockets: [new WebSocketInterface(line.webSocketUrl)],
      uri: address,
      password: line.password,
      session_timers: false,
    });

    const ready = () => setStatus('ready');
    const offline = () => setStatus('offline');
    const connecting = () => setStatus('connecting');

    const onNew = () => setCallCount((count) => count + 1);

    const session = ({ session: next }: RTCSessionEvent) => {
      if (busy.current) next.terminate({ status_code: 486 });
      else follow(next, setCall, onNew, audio, busy);
    };

    ua.on('registered', ready);
    ua.on('registrationFailed', offline);
    ua.on('unregistered', offline);
    ua.on('disconnected', offline);
    ua.on('connecting', connecting);
    ua.on('newRTCSession', session);
    ua.start();
    agent.current = ua;

    return () => {
      ua.off('registered', ready);
      ua.off('registrationFailed', offline);
      ua.off('unregistered', offline);
      ua.off('disconnected', offline);
      ua.off('connecting', connecting);
      ua.off('newRTCSession', session);
      ua.stop();
      agent.current = null;
      busy.current = false;
    };
  }, [line.webSocketUrl, address, line.password, audio]);

  useAskBeforeLeaving(Boolean(call));

  const update = (patch: Partial<PhoneCall>) =>
    setCall((current) => current && { ...current, ...patch });

  return {
    status: address ? status : 'offline',
    call,
    callCount,
    dial: useDial(line, agent, busy, pcConfig),
    answer: useAnswer(call, pcConfig),
    hangUp: () => call?.session.terminate(),
    press: (digit: string) => call?.session.sendDTMF(digit),
    toggleMute: () => {
      if (!call) return;

      if (call.muted) call.session.unmute({ audio: true });
      else call.session.mute({ audio: true });

      update({ muted: !call.muted });
    },
    toggleHold: () => {
      if (!call) return;

      if (call.held) call.session.unhold();
      else call.session.hold();

      update({ held: !call.held });
    },
  };
};

export type Phone = ReturnType<typeof useSip>;
