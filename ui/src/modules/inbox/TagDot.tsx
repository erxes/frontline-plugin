import { useQuery } from '@tanstack/react-query';
import { conversationTags } from './queries.ts';

/** The conversation tags among `tagIds`, in the tags' own order, from the one shared query. */
export const usePickedTags = (tagIds: string[]) =>
  (useQuery(conversationTags).data?.data ?? []).filter((tag) => tagIds.includes(tag.id));

/** A tag's colour as a dot; a tag without one shows none. */
export const TagDot = ({ color }: { color: string | null }) => {
  if (!color) return null;

  const dot: Record<`--${string}`, string> = { '--tag-color': color };

  return <span aria-hidden style={dot} className="size-2 shrink-0 rounded-full bg-(--tag-color)" />;
};

/** How many tag dots a row shows before the rest count as +N. */
const ROW_TAGS = 3;

/** The conversation's tags as coloured dots beside its preview, each named on hover. */
export const RowTags = ({ tagIds }: { tagIds: string[] }) => {
  const tags = usePickedTags(tagIds).filter((tag) => tag.colorCode);

  if (tags.length === 0) return null;

  const names = tags.map((tag) => tag.name).join(', ');
  const rest = tags.length - ROW_TAGS;

  return (
    <span title={names} className="flex shrink-0 items-center gap-0.5">
      {tags.slice(0, ROW_TAGS).map((tag) => (
        <TagDot key={tag.id} color={tag.colorCode} />
      ))}
      {rest > 0 && <span className="text-xs text-muted-foreground">+{rest}</span>}
      <span className="sr-only">{names}</span>
    </span>
  );
};
