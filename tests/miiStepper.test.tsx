import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import MiiStepper from '../src/components/MiiStepper';

describe('home Mii stepper', () => {
  it('shows only the option name, without a position counter', () => {
    const options = Array.from({ length: 12 }, (_, i) => `Style ${i}`);
    const html = renderToStaticMarkup(
      <MiiStepper label="Eyes" options={options} value={2} language="en" onChange={() => {}} />,
    );
    expect(html).toContain('Style 2');
    expect(html).not.toContain('3/12');
  });
});
