import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePasskeySupport } from './passkeySupport';

function Probe() {
  return <p>{usePasskeySupport() ? 'yes' : 'no'}</p>;
}

afterEach(() => vi.unstubAllGlobals());

describe('usePasskeySupport', () => {
  it('is false in the server’s HTML, whatever the browser can do', () => {
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
    expect(renderToString(<Probe />)).toContain('no');
  });

  it('follows the browser once drawn there', () => {
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
    const { unmount } = render(<Probe />);
    expect(screen.getByText('yes')).toBeInTheDocument();
    unmount();
    vi.stubGlobal('PublicKeyCredential', undefined);
    render(<Probe />);
    expect(screen.getByText('no')).toBeInTheDocument();
  });
});
