import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import App from './App';
import PlayerHost from './player/PlayerHost';

describe('App', () => {
  it('mounts without throwing', () => {
    expect(() => render(<PlayerHost first={App} look="classic" />)).not.toThrow();
  });
});
