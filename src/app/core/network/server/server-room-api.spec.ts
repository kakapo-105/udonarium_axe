import http from '@axe/core/network/server/contract/http.json';
import {
  createRoom,
  deleteBackup,
  deleteRoom,
  fetchOperatorContact,
  findRoom,
  listBackups,
  listRooms,
  restoreBackup,
  ServerRoomApiError,
  takeBackup,
} from '@axe/core/network/server/server-room-api';

describe('the room server’s HTTP API, held to the server’s contract', () => {
  let sent: { url: string; method: string; body: unknown; authorization: string | null }[];
  let answer: Response;

  beforeEach(() => {
    sent = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      sent.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
        authorization: headers.get('Authorization'),
      });
      return answer;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('opens a room as the server takes it, and reads its answer', async () => {
    answer = json(201, http.createRoomResponse);

    const created = await createRoom('https://rooms.example', http.createRoomRequest, 'access-1');

    expect(created).toEqual(http.createRoomResponse);
    expect(sent[0]).toEqual({
      url: 'https://rooms.example/v1/rooms',
      method: 'POST',
      body: http.createRoomRequest,
      authorization: 'Bearer access-1',
    });
  });

  it('uses the backup HTTP contract with a bearer token', async () => {
    const base = 'https://rooms.example';
    const key = http.restoreRoomResponse.roomKey;
    const id = http.manualBackup.id;
    const path = `${base}/v1/rooms/${key}/backups`;
    answer = json(200, http.roomBackups);
    expect(await listBackups(base, key, 'access')).toEqual(http.roomBackups);
    answer = json(201, http.manualBackup);
    expect(await takeBackup(base, key, 'access')).toEqual(http.manualBackup);
    answer = new Response(null, { status: 204 });
    await deleteBackup(base, key, id, 'access');
    answer = json(201, http.restoreRoomResponse);
    expect(await restoreBackup(base, key, id, http.restoreRoomRequest.name, 'access')).toEqual(
      http.restoreRoomResponse
    );
    expect(sent).toEqual([
      { url: path, method: 'GET', body: null, authorization: 'Bearer access' },
      { url: path, method: 'POST', body: null, authorization: 'Bearer access' },
      { url: `${path}/${id}`, method: 'DELETE', body: null, authorization: 'Bearer access' },
      { url: `${path}/${id}/restore`, method: 'POST', body: http.restoreRoomRequest, authorization: 'Bearer access' },
    ]);
  });

  it('rejects invalid backup responses and keeps refusals from the server', async () => {
    const base = 'https://rooms.example';
    answer = json(200, { ...http.roomBackups, backups: [{ ...http.manualBackup, kind: 'unknown' }] });
    await expect(listBackups(base, 'room', null)).rejects.toMatchObject({ code: 'bad-response' });
    const autoFailure = { at: 1_765_000_000_000, reason: 'too-large' };
    answer = json(200, { ...http.roomBackups, autoFailure });
    expect(await listBackups(base, 'room', null)).toEqual({ ...http.roomBackups, autoFailure });
    answer = json(200, { ...http.roomBackups, autoFailure: { at: 1, reason: 'unknown' } });
    await expect(listBackups(base, 'room', null)).rejects.toMatchObject({ code: 'bad-response' });
    answer = json(201, { ...http.manualBackup, bytes: -1 });
    await expect(takeBackup(base, 'room', 'access')).rejects.toMatchObject({ code: 'bad-response' });
    answer = json(409, { error: 'owned-room-limit' });
    await expect(restoreBackup(base, 'room', 'backup', 'new', 'access')).rejects.toMatchObject({
      code: 'owned-room-limit',
    });
  });

  it('reads the room list as the server answers it, marks included', async () => {
    answer = json(200, http.roomList);

    expect(await listRooms('https://rooms.example', 'access-1')).toEqual(http.roomList.rooms);
  });

  it('finds one room by its key as the server answers it, and nothing for a key it has no room for', async () => {
    answer = json(200, http.room);
    expect(await findRoom('https://rooms.example', 'k'.repeat(32), 'access-1')).toEqual(http.room.room);
    expect(sent.at(-1)).toMatchObject({
      url: `https://rooms.example/v1/rooms/${'k'.repeat(32)}`,
      authorization: 'Bearer access-1',
    });

    answer = json(404, { error: 'room-not-found' });
    expect(await findRoom('https://rooms.example', 'k'.repeat(32))).toBeNull();

    answer = json(429, { error: 'rate-limited' });
    await expect(findRoom('https://rooms.example', 'k'.repeat(32))).rejects.toBeInstanceOf(ServerRoomApiError);
  });

  it('reads an error the way the server answers one', async () => {
    answer = json(404, http.error);

    const failure = await deleteRoom('https://rooms.example', 'k'.repeat(32), 'access-1').catch((error) => error);

    expect(failure).toBeInstanceOf(ServerRoomApiError);
    expect((failure as ServerRoomApiError).code).toBe(http.error.error);
    expect((failure as ServerRoomApiError).contact).toBeNull();
  });

  it('keeps the operator’s contact a ban or a stop came with, and nothing that is not one', async () => {
    answer = json(403, { error: 'banned', contact: 'mailto:admin@example.com' });
    const banned = (await listRooms('https://rooms.example').catch((error) => error)) as ServerRoomApiError;
    answer = json(503, { error: 'paused', contact: 'javascript:alert(1)' });
    const paused = (await createRoom('https://rooms.example', http.createRoomRequest).catch(
      (error) => error
    )) as ServerRoomApiError;

    expect([banned.code, banned.contact]).toEqual(['banned', 'mailto:admin@example.com']);
    expect([paused.code, paused.contact]).toEqual(['paused', null]);
  });

  it('asks the server for the operator’s contact, and has none where it gives none or is older than that', async () => {
    answer = json(200, { contact: 'https://example.com/contact' });
    expect(await fetchOperatorContact('https://rooms.example')).toBe('https://example.com/contact');
    expect(sent.at(-1)).toMatchObject({ url: 'https://rooms.example/v1/contact', method: 'GET' });

    answer = json(200, { contact: null });
    expect(await fetchOperatorContact('https://rooms.example')).toBeNull();
    answer = json(404, { error: 'not-found' });
    expect(await fetchOperatorContact('https://rooms.example')).toBeNull();
    expect(await fetchOperatorContact('')).toBeNull();
  });
});
