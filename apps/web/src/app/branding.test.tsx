import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeBranding } from '@/test/fake-branding';
import { renderApp } from '@/test/render-app';

describe('useBranding', () => {
  it('shows the placeholders by default', async () => {
    renderApp('/login');
    expect((await screen.findAllByText('Your Company Name')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Construction ERP/).length).toBeGreaterThan(0);
  });

  it('shows the company name and logo saved in settings on the sign-in page, without signing in', async () => {
    fakeBranding.branding = {
      companyName: 'Acme Builders',
      productName: 'Acme Works',
      logoUrl: '/acme.svg',
    };
    const { container } = renderApp('/login');
    expect((await screen.findAllByText('Acme Builders')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Your Company Name')).not.toBeInTheDocument();
    expect(container.querySelector('img[src="/acme.svg"]')).not.toBeNull();
  });

  it('falls back to the placeholders when branding cannot be loaded', async () => {
    fakeBranding.get.mockRejectedValue(new Error('no API (demo mode)'));
    renderApp('/login');
    await waitFor(() => expect(fakeBranding.get).toHaveBeenCalled());
    expect((await screen.findAllByText('Your Company Name')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Construction ERP/).length).toBeGreaterThan(0);
  });

  it('sets the browser tab title from the saved product name', async () => {
    fakeBranding.branding = {
      companyName: 'Acme Builders',
      productName: 'Acme Works',
      logoUrl: '/a.svg',
    };
    renderApp('/login');
    await waitFor(() => expect(document.title).toContain('Acme Works'));
  });
});
