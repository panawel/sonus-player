import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Menu from './Menu.jsx';
import Picker from './Picker.jsx';
import Field from './Field.jsx';
import Toast from './Toast.jsx';

const at = { left: 10, right: 10, top: 10, bottom: 10 };

describe('the menu', () => {
  it('drops lines with nothing on one side, and what was left out', () => {
    const { container } = render(<Menu at={at} onClose={() => {}} items={['-', false, { label: 'A', onPick() {} }, '-', null, '-', { label: 'B', onPick() {} }, '-']} />);
    expect(container.querySelectorAll('hr')).toHaveLength(1);
  });
  it('arrows pass over what cannot be picked, and a pick closes it first', () => {
    const calls = [];
    render(<Menu at={at} onClose={() => calls.push('close')} items={[{ label: 'A', disabled: true, onPick() {} }, { label: 'B', onPick: () => calls.push('B') }]} />);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(document.activeElement.textContent).toBe('B');
    fireEvent.click(document.activeElement);
    expect(calls).toEqual(['close', 'B']);
  });
});

describe('the picker', () => {
  const items = [{ id: 1, label: 'Café' }, { id: 2, label: 'Long drive' }];
  it('finds without accents, and Return picks', () => {
    const onPick = vi.fn();
    render(<Picker at={at} label="Add to" items={items} onPick={onPick} onClose={() => {}} />);
    const input = screen.getByRole('textbox');
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: 'cafe' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith(items[0]);
  });
  it('offers what was typed as a new one, unless it is there', () => {
    const onCreate = vi.fn();
    render(<Picker at={at} label="Add to" items={items} onPick={() => {}} onCreate={onCreate} onClose={() => {}} />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'cafe' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.change(input, { target: { value: 'Friday' } });
    fireEvent.click(screen.getByText('New: Friday'));
    expect(onCreate).toHaveBeenCalledWith('Friday');
  });
});

it('a search field: Escape empties it, then lets go', () => {
  const onChange = vi.fn(), onLeave = vi.fn();
  const { rerender } = render(<Field search label="Search" value="x" onChange={onChange} onLeave={onLeave} />);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
  expect(onChange).toHaveBeenCalledWith('');
  expect(onLeave).not.toHaveBeenCalled();
  rerender(<Field search label="Search" value="" onChange={onChange} onLeave={onLeave} />);
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
  expect(onLeave).toHaveBeenCalled();
});

it('a message shows two buttons at most', () => {
  render(<Toast text="Removed" actions={[1, 2, 3].map((n) => ({ label: `b${n}`, onPick() {} }))} progress={0.5} />);
  expect(screen.getAllByRole('button')).toHaveLength(2);
});
