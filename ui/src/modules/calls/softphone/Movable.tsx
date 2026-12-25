import {
  DndContext,
  type DraggableSyntheticListeners,
  PointerSensor,
  useDndMonitor,
  useDraggable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { restrictToWindowEdges } from '@dnd-kit/modifiers';
import { stored } from 'erxes-ui';
import { useAtom } from 'jotai';
import { createContext, type ReactNode, use } from 'react';
import { z } from 'zod';
import { PLUGIN } from '~/plugin.ts';

/** How far the phone sits from core's bottom-right corner, kept in this browser. */
const offsetState = stored({
  key: `erxes:${PLUGIN}:softphone-offset`,
  schema: z.object({ x: z.number(), y: z.number() }),
  initial: { x: 0, y: 0 },
});

/** What stays on screen of the phone's corner button, so a smaller window never loses it. */
const KEEP_PX = 72;

/** Left and up only: core puts the phone in the bottom-right corner, so the offset is never positive. */
const onScreen = ({ x, y }: { x: number; y: number }) => ({
  x: Math.min(0, Math.max(x, KEEP_PX - window.innerWidth)),
  y: Math.min(0, Math.max(y, KEEP_PX - window.innerHeight)),
});

/**
 * The pointer lets go over the grabbed button, which then takes it as a click: the drop swallows
 * that one click, and nothing later.
 */
const swallow = (event: MouseEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

const swallowClick = () => {
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }));
};

const HandleContext = createContext<DraggableSyntheticListeners>(undefined);

/** Spread on the parts the member grabs to move the phone: its corner button and its call bar. */
export const useMoveHandle = () => use(HandleContext);

const Moved = ({ children }: { children: ReactNode }) => {
  const [offset, setOffset] = useAtom(offsetState);
  const { setNodeRef, listeners, transform } = useDraggable({ id: 'softphone' });
  const { x, y } = onScreen(offset);

  useDndMonitor({
    onDragEnd: ({ delta }) => {
      swallowClick();
      setOffset(onScreen({ x: x + delta.x, y: y + delta.y }));
    },
  });

  return (
    <div
      ref={setNodeRef}
      className="flex translate-x-(--move-x) translate-y-(--move-y) flex-col items-end gap-2"
      style={{
        '--move-x': `${x + (transform?.x ?? 0)}px`,
        '--move-y': `${y + (transform?.y ?? 0)}px`,
      }}
    >
      <HandleContext value={listeners}>{children}</HandleContext>
    </div>
  );
};

/**
 * The phone, moved anywhere on the screen by its handles and kept there across pages and visits.
 * A press that moves under 4 px stays a click.
 */
export const Movable = ({ children }: { children: ReactNode }) => {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  return (
    <DndContext sensors={sensors} modifiers={[restrictToWindowEdges]}>
      <Moved>{children}</Moved>
    </DndContext>
  );
};
