import { describe, expect, it } from 'vitest';
import specTokens from '../../../docs/ui/tokens.css?raw';
import tokens from './tokens.css?raw';

// Every source file's text, read by Vite (no Node APIs needed; vite.config sets css: true so CSS
// comes through as text instead of an empty string).
const sources = import.meta.glob<string>(['/src/**/*.{css,ts,tsx}', '!/src/**/*.test.{ts,tsx}', '!/src/styles/tokens.css'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

const normalise = (s: string) => s.replace(/\r\n/g, '\n');

describe('Design tokens (UI-SPEC 2, slice 1)', () => {
  it('UI-SPEC 2: the app uses the UI pack tokens unchanged', () => {
    expect(tokens).toContain('--color-accent'); // really read, not an empty stand-in
    expect(normalise(tokens)).toBe(normalise(specTokens));
  });

  it('UI-SPEC 2: no colour is hard-coded outside tokens.css', () => {
    const colour = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/;
    expect(Object.keys(sources).length).toBeGreaterThan(10); // the glob really found the sources
    const offenders = Object.entries(sources).flatMap(([file, text]) =>
      text
        .split(/\r?\n/)
        .map((line, i) => ({ line, at: `${file}:${i + 1}` }))
        .filter(({ line }) => colour.test(line))
        .map(({ at, line }) => `${at}  ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it('UI-SPEC 4: task names in task tables look like links (link colour, not body ink)', () => {
    const css = sources['/src/styles/screens.css'];
    const rule = /\.task-queue \.data-table tbody th a \{([^}]*)\}/.exec(css);
    expect(rule, 'task link rule').not.toBeNull();
    expect(rule![1]).toContain('color: var(--color-accent)');
  });
});
