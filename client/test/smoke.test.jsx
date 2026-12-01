// Renders the real screens against a running API (npm run dev in /server, after `npm run seed`):
//   VITE_API_URL=http://localhost:4000 npm test
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../src/App.jsx';
import { AuthProvider } from '../src/auth.jsx';
import { ToastProvider } from '../src/ui.jsx';
import { API_BASE, setToken } from '../src/api.js';

// Charts need real pixel sizes to draw; give them a fixed one so clicks on bars and slices can be tested.
vi.mock('recharts', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, ResponsiveContainer: ({ children, height = 250 }) => React.cloneElement(children, { width: 600, height }) };
});

const tokens = {};
const errors = [];

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation((...args) => { errors.push(args.map(String).join(' ').slice(0, 300)); });
  for (const [role, email] of [['admin', 'dana@northwind.test'], ['agent', 'marcus@northwind.test'], ['customer', 'priya@example.test']]) {
    const res = await fetch(`${API_BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'demo1234' }) });
    tokens[role] = (await res.json()).token;
    expect(tokens[role], `could not log in as ${email}. Is the server running and seeded?`).toBeTruthy();
  }
});
afterEach(() => { cleanup(); setToken(null); });

function renderAt(path, role) {
  setToken(role ? tokens[role] : null);
  return render(
    <MemoryRouter initialEntries={[path]}><ToastProvider><AuthProvider><App /></AuthProvider></ToastProvider></MemoryRouter>,
  );
}

describe('public pages', () => {
  it('landing page', async () => {
    renderAt('/');
    expect(await screen.findByText(/keeps its promises/i)).toBeTruthy();
  });
  it('help center form loads the organization', async () => {
    renderAt('/help/northwind');
    expect(await screen.findByText(/How can Northwind Support help/i)).toBeTruthy();
  });
  it('invalid rating link shows an error', async () => {
    renderAt('/rate/not-a-real-token');
    expect(await screen.findByText(/not valid/i)).toBeTruthy();
  });
  it('demo login buttons sign you in', async () => {
    renderAt('/login');
    fireEvent.click(await screen.findByRole('button', { name: /Admin/ }));
    expect(await screen.findByText(/Open now/i)).toBeTruthy();
  });
  it('wrong password shows an error', async () => {
    renderAt('/login');
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'dana@northwind.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText(/incorrect/i)).toBeTruthy();
  });
});

describe('admin', () => {
  it('dashboard', async () => {
    renderAt('/dashboard', 'admin');
    expect(await screen.findByText(/Good (morning|afternoon|evening), Dana/)).toBeTruthy();
    expect(await screen.findByText('Past their deadline')).toBeTruthy();
    expect(screen.getByText('Customer ratings')).toBeTruthy();
  });
  it('ticket list with filters and detail', async () => {
    renderAt('/tickets', 'admin');
    const links = await waitFor(() => { const l = document.querySelectorAll('a.t-subject'); expect(l.length).toBeGreaterThan(5); return l; });
    expect(screen.getByText('Active')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Overdue' }));
    await waitFor(() => expect(screen.getAllByText(/Overdue|No tickets/).length).toBeGreaterThan(0));
    cleanup();
    const list = await (await fetch(`${API_BASE}/api/tickets?view=all&pageSize=5`, { headers: { Authorization: `Bearer ${tokens.admin}` } })).json();
    renderAt(`/tickets/${list.tickets[0].id}`, 'admin');
    expect(await screen.findByText('History')).toBeTruthy();
    expect(screen.getByText('Deadlines')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Send reply|Add note/ })).toBeTruthy();
    expect(links.length).toBeGreaterThan(0);
  });
  it('team, audit log, performance', async () => {
    renderAt('/team', 'admin');
    expect(await screen.findByText('Marcus Lee')).toBeTruthy();
    cleanup();
    renderAt('/audit', 'admin');
    expect(await screen.findByText(/Every change to every ticket/)).toBeTruthy();
    await waitFor(() => expect(document.querySelectorAll('tbody tr').length).toBeGreaterThan(10));
    cleanup();
    renderAt('/performance', 'admin');
    expect(await screen.findByText('Team performance')).toBeTruthy();
    await waitFor(() => expect(document.querySelectorAll('.leaderboard tbody tr').length).toBe(4));
    expect(await screen.findByText('Customer reviews')).toBeTruthy();
    fireEvent.click(screen.getByText('Tomás Okafor'));
    await waitFor(() => expect(document.querySelector('.agent-detail h2').textContent).toBe('Tomás Okafor'));
  });
  it('settings tabs', async () => {
    renderAt('/settings', 'admin');
    expect(await screen.findByText('Response deadlines')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Automation' }));
    expect(await screen.findByText(/assign it to/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Website and API' }));
    expect(await screen.findByText('API keys')).toBeTruthy();
    expect(await screen.findByText(/Add a contact form/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Webhooks' }));
    expect(await screen.findByText(/Send events to another system/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Email and links' }));
    expect(await screen.findByText(/Public pages for your customers/)).toBeTruthy();
  });
});

describe('dashboard drill-down', () => {
  const statCard = (label) => [...document.querySelectorAll('a.stat-link')].find((a) => a.querySelector('.stat-label').textContent === label);
  const selectValue = (label) => screen.getByLabelText(label).value;
  const filtersText = () => document.body.textContent;

  it('stat cards link to the matching ticket lists', async () => {
    renderAt('/dashboard', 'admin');
    const link = (label) => statCard(label).getAttribute('href');
    await screen.findByText('Open now');
    expect(link('Open now')).toContain('view=active');
    expect(link('Past deadline')).toContain('view=overdue');
    expect(link('Resolved')).toContain('resolvedWithin=30');
    expect(link('SLA met')).toContain('sla=met');
    expect(link('Unassigned')).toContain('view=unassigned');
    expect(link('Avg first response')).toBe('/performance');
    fireEvent.click(statCard('Past deadline'));
    expect(await screen.findByRole('tab', { name: 'Overdue', selected: true })).toBeTruthy();
  });

  it('clicking Resolved shows a removable filter chip', async () => {
    renderAt('/dashboard', 'admin');
    await screen.findByText('Open now');
    fireEvent.click(statCard('Resolved'));
    const chip = await screen.findByRole('button', { name: /Remove filter: Resolved in the last 30 days/ });
    await waitFor(() => expect(document.querySelectorAll('a.t-subject').length).toBeGreaterThan(0));
    fireEvent.click(chip);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Remove filter/ })).toBeNull());
  });

  it('status legend, priority bars, category bars and rating links open filtered lists', async () => {
    renderAt('/dashboard', 'admin');
    await screen.findByText('All tickets by status');
    const legend = [...document.querySelectorAll('.key-list a')].find((a) => a.textContent.startsWith('Resolved'));
    fireEvent.click(legend);
    await waitFor(() => expect(selectValue('Status')).toBe('resolved'));
    cleanup();

    renderAt('/dashboard', 'admin');
    await screen.findByText('Open by priority');
    await waitFor(() => expect(document.querySelectorAll('.recharts-bar-rectangle').length).toBeGreaterThan(3));
    fireEvent.click(document.querySelector('.recharts-bar-rectangle'));
    await waitFor(() => expect(selectValue('Priority')).toBe('urgent'));
    cleanup();

    renderAt('/dashboard', 'admin');
    await screen.findByText('What people ask about');
    await waitFor(() => expect(document.querySelectorAll('.recharts-bar-rectangle').length).toBeGreaterThan(5));
    const bars = document.querySelectorAll('.recharts-bar-rectangle');
    fireEvent.click(bars[bars.length - 1]);
    await waitFor(() => expect(selectValue('Category')).not.toBe(''));
    expect(filtersText()).toContain('Created in the last 30 days');
    cleanup();

    renderAt('/dashboard', 'admin');
    await screen.findByText('Customer ratings');
    fireEvent.click([...document.querySelectorAll('.split-legend a')].find((a) => a.textContent.includes('Bad')));
    expect(await screen.findByRole('button', { name: /Rated bad \(1-2\) in the last 30 days/ })).toBeTruthy();
  });

  it('clicking a slice of the status donut opens that status', async () => {
    renderAt('/dashboard', 'admin');
    await screen.findByText('All tickets by status');
    await waitFor(() => expect(document.querySelectorAll('.recharts-pie-sector').length).toBeGreaterThan(2));
    fireEvent.click(document.querySelector('.recharts-pie-sector'));
    await waitFor(() => expect(selectValue('Status')).not.toBe(''));
  });
});

describe('agent and customer', () => {
  it('agent sees their own performance and cannot open admin pages', async () => {
    renderAt('/performance', 'agent');
    expect(await screen.findByText('Your performance')).toBeTruthy();
    expect(document.querySelector('.leaderboard')).toBeNull();
    cleanup();
    renderAt('/team', 'agent');
    expect(await screen.findByText(/Good (morning|afternoon|evening), Marcus/)).toBeTruthy();
  });
  it('customer portal', async () => {
    renderAt('/tickets', 'customer');
    expect(await screen.findByRole('heading', { name: 'My tickets' })).toBeTruthy();
    expect(screen.queryByText('Dashboard')).toBeNull();
    await waitFor(() => expect(document.querySelectorAll('a.t-subject').length + document.querySelectorAll('.empty').length).toBeGreaterThan(0));
    const first = document.querySelector('a.t-subject');
    if (first) {
      fireEvent.click(first);
      expect(await screen.findByText('Status')).toBeTruthy();
      expect(screen.queryByText('Internal note')).toBeNull();
      expect(screen.queryByText('History')).toBeNull();
    }
  });
  it('new ticket modal opens', async () => {
    renderAt('/tickets', 'customer');
    fireEvent.click(await screen.findByRole('button', { name: /New ticket/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Subject')).toBeTruthy();
  });
});

describe('quality', () => {
  it('no React warnings or errors were logged', () => {
    const real = errors.filter((e) => !/not wrapped in act|ResponsiveContainer|width\(0\)/i.test(e));
    expect(real, real.join('\n')).toEqual([]);
  });
});
