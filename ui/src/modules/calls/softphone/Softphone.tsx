import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLiveSignal } from 'erxes-ui';
import { PLUGIN } from '~/plugin.ts';
import { lazy, Suspense } from 'react';
import { phoneLinesQuery } from '@/calls/queries.ts';
import { CallProRing } from './CallProRing.tsx';

// JsSIP loads only for a member who has a line.
const SipPhone = lazy(async () => ({ default: (await import('./SipPhone.tsx')).SipPhone }));

/**
 * Core's `floatingWidget`, mounted once and kept across navigation: the member's softphone,
 * signed in for as long as they are in erxes, once an admin gives their extension a SIP password
 * (the PBX's operators). It shows only while a call rings or is on; the Phone page draws the rest.
 * CallPro calls, which ring no softphone, ring here for every member of their channels. JsSIP
 * loads for no member without a line, or without `call.view`.
 */
export const Softphone = () => {
  const client = useQueryClient();
  useLiveSignal(PLUGIN, 'phone.lines', () => {
    void client.invalidateQueries({ queryKey: phoneLinesQuery.queryKey });
  });
  const [first, ...more] = useQuery(phoneLinesQuery).data ?? [];

  return (
    <>
      <CallProRing />
      {first && (
        <Suspense fallback={null}>
          <SipPhone lines={[first, ...more]} />
        </Suspense>
      )}
    </>
  );
};
