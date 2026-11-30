import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { orpc } from '~/orpc.ts';
import type { Line } from './useSip.ts';

/** How often the phone asks again for a call the PBX hasn't reported yet. */
const ASK_AGAIN_MS = 3000;

/**
 * The call as erxes knows it, once the PBX has reported it: its conversation, for the note, and
 * its customer's name when core has one. Kept under `callCount`, so it outlasts the call for the
 * note, and a new call starts with neither.
 */
export const useCurrentCall = (line: Line, callCount: number, onCall: boolean) => {
  const input = { accountId: line.accountId };

  const current = useQuery({
    ...orpc.calls.phone.current.queryOptions({ input }),
    queryKey: [...orpc.calls.phone.current.queryKey({ input }), callCount],
    enabled: onCall,
    refetchInterval: (query) => (query.state.data ? false : ASK_AGAIN_MS),
  });

  const customerId = current.data?.customerId;

  const caller = useQuery({
    ...orpc.calls.phone.caller.queryOptions({ input: { customerId: customerId ?? '' } }),
    enabled: customerId !== undefined,
    retry: false,
  });

  return { current: current.data ?? null, caller: caller.data?.name ?? null };
};

/** The call's row in erxes, null until the PBX reports the call. */
export type CurrentCall = ReturnType<typeof useCurrentCall>['current'];

/** A call the member talked on, with its caller's name when core has one, for its note. */
export type NotedCall = { call: NonNullable<CurrentCall>; caller: string | null };

/**
 * The notes of the calls the member talked on, newest first, each open until they close it: a
 * new call adds its own and leaves the others, so the member can still write up the last one.
 */
export const useCallNotes = (talking: boolean, current: CurrentCall, caller: string | null) => {
  const [notes, setNotes] = useState<(NotedCall & { open: boolean })[]>([]);
  const kept = current && notes.find((note) => note.call.id === current.id);

  // Kept in render, as the call and its caller's name arrive.
  if (talking && current && !kept) setNotes([{ call: current, caller, open: true }, ...notes]);
  else if (kept && caller && kept.caller !== caller)
    setNotes(notes.map((note) => (note === kept ? { ...note, caller } : note)));

  // Closed notes stay listed, so a call still on doesn't bring its note back.
  const closeNote = useCallback(
    (id: string) =>
      setNotes((list) =>
        list.map((note) => (note.call.id === id ? { ...note, open: false } : note)),
      ),
    [],
  );

  return { notes: notes.filter((note) => note.open), closeNote };
};
