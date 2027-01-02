// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '../test/fake-server.ts';
import { status } from '../test/fixtures.ts';
import { Settings } from './Settings.tsx';

let server: FakeServer;
let keySet: boolean;
beforeEach(() => {
  keySet = true;
  server = new FakeServer()
    .on('GET /api/settings', () => ({
      budget: { type: 'percent', percent: 125 },
      currency: null,
      models: {},
      anthropicKey: keySet ? '••••wxyz' : null,
    }))
    .on('GET /api/setup', () =>
      status({ key: { set: keySet, masked: keySet ? '••••wxyz' : '(not set)' }, completed: true }),
    )
    .on('GET /api/models', () => ({
      models: [
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      ],
      steps: [{ step: 'rank', default: 'claude-haiku-5-5', current: 'claude-haiku-5-5' }],
    }))
    .on('PUT /api/settings/currency', (body) => ({ currency: body }))
    .on('PUT /api/settings/models', (body) => ({ models: body }))
    .on('DELETE /api/settings/key', () => {
      keySet = false;
      return status({ completed: true });
    })
    .on('GET /api/profile', () => ({
      contact: { name: 'Robin Vale', email: 'robin.vale@example.com', links: [] },
      workAuthorization: { authorizedCountries: [], needsSponsorship: false },
      demographics: { mode: 'prefer_not_to_say', answers: {} },
      standardAnswers: [],
    }))
    .on('GET /api/preferences', () => ({
      titles: [],
      locations: [],
      workplaces: [],
      seniorities: [],
      skipCompanies: [],
      maxPostingAgeDays: 45,
    }))
    .on('POST /api/data/delete', () => ({
      deleted: true,
      status: status({ key: { set: true, masked: '••••wxyz' } }),
    }));
  vi.stubGlobal('fetch', server.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Settings', () => {
  it('saves the second currency and model choices', async () => {
    const user = userEvent.setup();
    render(<Settings onDataDeleted={vi.fn()} />);
    await user.type(await screen.findByLabelText(/Currency code/), 'cad');
    await user.type(screen.getByLabelText(/Units per 1 USD/), '1.37');
    await user.click(screen.getByRole('button', { name: 'Save currency' }));
    expect((await screen.findByRole('status')).textContent).toBe('Second currency saved.');

    await user.selectOptions(screen.getByLabelText('rank'), 'claude-sonnet-5-5');
    await user.click(screen.getByRole('button', { name: 'Save models' }));
    await waitFor(() => expect(server.paths('PUT')).toContain('PUT /api/settings/models'));
    const sent = (path: string) => server.calls.find((c) => `${c.method} ${c.path}` === path)?.body;
    expect(sent('PUT /api/settings/currency')).toEqual({ code: 'CAD', ratePerUsd: 1.37 });
    expect(sent('PUT /api/settings/models')).toEqual({ rank: 'claude-sonnet-5-5' });
  });

  it('removes the key from .env', async () => {
    const user = userEvent.setup();
    render(<Settings onDataDeleted={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Remove key' }));
    expect((await screen.findByRole('status')).textContent).toBe('Key removed from .env.');
    expect(screen.queryByRole('button', { name: 'Remove key' })).toBeNull();
  });

  it('deletes all data only after DELETE is typed', async () => {
    const user = userEvent.setup();
    const onDataDeleted = vi.fn();
    render(<Settings onDataDeleted={onDataDeleted} />);
    const button = await screen.findByRole('button', { name: 'Delete all my data' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'delete');
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await user.clear(screen.getByLabelText('Type DELETE to confirm'));
    await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await user.click(button);
    await waitFor(() =>
      expect(onDataDeleted).toHaveBeenCalledWith(expect.objectContaining({ completed: false })),
    );
    expect(server.calls.find((c) => c.path === '/api/data/delete')?.body).toEqual({
      confirm: 'DELETE',
    });
  });
});
