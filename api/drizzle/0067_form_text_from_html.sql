-- The old form builder saved field descriptions, and sometimes form texts, as rich-text HTML
-- (`<p>…</p><p></p>`). Forms here keep them as plain text, so an embed printed the tags.
-- frontline_html_text turns HTML into its text: a link becomes `[label](url)`, which the embed
-- draws as a link, a paragraph, line break or list item ends a line, other tags go, and the
-- common entities read as their characters.
CREATE FUNCTION frontline_html_text(html text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(btrim(regexp_replace(regexp_replace(
    replace(replace(replace(replace(replace(replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              regexp_replace(html, '<a\s[^>]*href="([^"]*)"[^>]*>\1</a>', '\1', 'gi'),
              '<a\s[^>]*href="([^"]*)"[^>]*>((?:[^<]|<[^/]|</[^a])*)</a>', '[\2](\1)', 'gi'),
            '<br\s*/?>|</(p|div|li|h[1-6])>', E'\n', 'gi'),
          '<li[^>]*>', '- ', 'gi'),
        '<[^>]*>', '', 'g'),
      '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&'),
    '[ \t]+\n', E'\n', 'g'), '\n{3,}', E'\n\n', 'g'), E' \n\t\r'), '')
$$;--> statement-breakpoint
-- Every form text the caller sees that holds HTML, as its text. scripts/import-mongo.ts runs it
-- after each copy of forms or fields; running it again changes nothing.
CREATE FUNCTION frontline_forms_plain_text() RETURNS void
LANGUAGE sql AS $$
  UPDATE frontline_form_fields SET description = frontline_html_text(description)
  WHERE description ~ '<[a-zA-Z/][^>]*>';

  UPDATE frontline_forms SET
    description = CASE WHEN description ~ '<[a-zA-Z/][^>]*>' THEN frontline_html_text(description) ELSE description END,
    thank_content = CASE WHEN thank_content ~ '<[a-zA-Z/][^>]*>' THEN frontline_html_text(thank_content) ELSE thank_content END,
    callout_body = CASE WHEN callout_body ~ '<[a-zA-Z/][^>]*>' THEN frontline_html_text(callout_body) ELSE callout_body END
  WHERE description ~ '<[a-zA-Z/][^>]*>' OR thank_content ~ '<[a-zA-Z/][^>]*>' OR callout_body ~ '<[a-zA-Z/][^>]*>';
$$;--> statement-breakpoint
-- Every organisation's forms, which the plugin's role sees without FORCE row-level security
-- until FORCE is back, in this transaction.
ALTER TABLE "frontline_forms" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_fields" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
SELECT frontline_forms_plain_text();--> statement-breakpoint
ALTER TABLE "frontline_forms" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "frontline_form_fields" FORCE ROW LEVEL SECURITY;
