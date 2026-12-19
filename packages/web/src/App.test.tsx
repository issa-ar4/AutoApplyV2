import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App.tsx';

describe('App', () => {
  it('renders the app name and the no-click-no-send promise', () => {
    const html = renderToString(<App />);
    expect(html).toContain('<h1>AutoApplyV2</h1>');
    expect(html).toContain('Nothing is sent without your click.');
  });
});
