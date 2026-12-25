import { expect, it } from 'vite-plus/test';
import { pool } from '#/db/client.ts';

it('a connection that drops in a transaction fails its query, and the pool opens another', async () => {
  const client = await pool.connect();

  try {
    const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');

    await client.query('BEGIN');

    const dropped = new Promise((resolve) => {
      client.once('end', resolve);
    });

    await pool.query('SELECT pg_terminate_backend($1)', [rows[0]?.pid]);
    await dropped;

    await expect(client.query('SELECT 1')).rejects.toThrow('not queryable');
  } finally {
    client.release();
  }

  await expect(pool.query('SELECT 1 AS ok')).resolves.toMatchObject({ rows: [{ ok: 1 }] });
});
