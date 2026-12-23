import { ORPCError } from '@orpc/server';
import { describe, expect, it, vi } from 'vite-plus/test';
import type * as CoreModule from '#/core.ts';
import { PERMISSIONS } from '#/permissions.ts';
import { clientAs } from '#/test/member.ts';

/** What core reads a file as, or how it refuses it, by organisation and file. */
const files = vi.hoisted(() => new Map<string, { name: string; text: string } | Error>());

vi.mock('#/core.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof CoreModule>();

  return {
    ...actual,
    core: {
      forOrg: (orgId: string) => ({
        files: {
          text: async ({ id }: { id: string }) => {
            const file = files.get(`${orgId}/${id}`);

            if (file instanceof Error) throw file;

            if (!file) throw new ORPCError('NOT_FOUND', { message: 'No such file' });

            return { ...file, truncated: false };
          },
        },
      }),
    },
  };
});

const ORG = 'org-kbf';

const read = (name: string, text: string) => {
  files.set(`${ORG}/file-1`, { name, text });

  return clientAs(ORG).knowledgebase.articles.readFile({ fileId: 'file-1' });
};

const refusal = (error: Error) => {
  files.set(`${ORG}/file-1`, error);

  return clientAs(ORG).knowledgebase.articles.readFile({ fileId: 'file-1' });
};

describe('an article read from a file', () => {
  it("takes a Word file's lines as paragraphs, and its name as the title", async () => {
    expect(await read('Return policy v1.2.docx', 'Буцаалт\n\n  Money back in 5 days.\n')).toEqual({
      title: 'Return policy v1.2',
      content: '<p>Буцаалт</p><p>Money back in 5 days.</p>',
    });
  });

  it("joins the lines a PDF wraps at the page's edge, and no others", async () => {
    const page = [
      'Буцаалтын журам',
      'We return your money within 5 working days to the card you paid with. If you paid',
      'in cash, come to the branch.',
      'Bring these with you when you come, or the branch cannot give you the money back:',
      '- Receipt',
      '- The box',
      '',
      'Questions? Call 7700-0000.',
    ];

    expect(await read('Guide.PDF', page.join('\n'))).toEqual({
      title: 'Guide',
      content: [
        '<p>Буцаалтын журам</p>',
        '<p>We return your money within 5 working days to the card you paid with. If you paid in cash, come to the branch.</p>',
        '<p>Bring these with you when you come, or the branch cannot give you the money back:</p>',
        '<p>- Receipt</p>',
        '<p>- The box</p>',
        '<p>Questions? Call 7700-0000.</p>',
      ].join(''),
    });
  });

  it('keeps a short-lined PDF, such as a price list, line by line', async () => {
    expect((await read('Prices.pdf', 'Black tea 3500\nMilk tea 6500')).content).toBe(
      '<p>Black tea 3500</p><p>Milk tea 6500</p>',
    );
  });

  it('shows markup in a file as text', async () => {
    expect((await read('x.docx', '<img src=x onerror=alert(1)> & <b>bold</b>')).content).toBe(
      '<p>&lt;img src=x onerror=alert(1)&gt; &amp; &lt;b&gt;bold&lt;/b&gt;</p>',
    );
  });

  it('cuts a long file to what an article can be saved with', async () => {
    const owner = clientAs(ORG);
    const topic = await owner.knowledgebase.topics.create({ title: 'Help' });

    const category = await owner.knowledgebase.categories.create({
      topicId: topic.id,
      title: 'Guides',
    });

    const article = await read(`${'long '.repeat(60)}.xlsx`, 'a < b & c\n'.repeat(150_000));

    expect(article.content.length).toBeGreaterThan(990_000);
    expect(article.content).toMatch(/<\/p>$/);

    const saved = await owner.knowledgebase.articles.create({
      categoryId: category.id,
      ...article,
    });

    expect(saved).toMatchObject({ title: article.title.trim(), content: article.content });
  });

  it("says why a file can't be read, in core's words", async () => {
    const scanned = 'The PDF has no text in it: its pages are probably scanned';

    await expect(
      refusal(new ORPCError('FILE_UNREADABLE', { status: 400, message: scanned })),
    ).rejects.toMatchObject({ code: 'FILE_UNREADABLE', status: 400, message: scanned });

    const busy = 'Other files are being read; try again in a moment';

    await expect(
      refusal(new ORPCError('FILE_BUSY', { status: 429, message: busy })),
    ).rejects.toMatchObject({ code: 'FILE_BUSY', status: 429, message: busy });

    await expect(
      refusal(new DOMException('The operation timed out', 'TimeoutError')),
    ).rejects.toMatchObject({
      code: 'TIMEOUT',
      message: 'The file took too long to read; try again',
    });
  });

  it("refuses another organisation's file, and a member who can't write articles", async () => {
    await read('ours.docx', 'Ours');

    await expect(
      clientAs('org-kbf-other').knowledgebase.articles.readFile({ fileId: 'file-1' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      clientAs(ORG, [PERMISSIONS.kbView]).knowledgebase.articles.readFile({ fileId: 'file-1' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
