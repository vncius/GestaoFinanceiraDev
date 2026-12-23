import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { CurrencyInput, digitsToCents } from './CurrencyInput';

function Harness({ initial = '', allowZero }: { initial?: string; allowZero?: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <CurrencyInput value={value} onChange={setValue} allowZero={allowZero} />
      <output data-testid="value">{value}</output>
    </>
  );
}

describe('digitsToCents', () => {
  it('usa só os dígitos, da direita para a esquerda', () => {
    expect(digitsToCents('R$ 15,00')).toBe(1500);
    expect(digitsToCents('1.234,56')).toBe(123456);
    expect(digitsToCents('abc')).toBe(0);
    expect(digitsToCents('R$ 0,05')).toBe(5);
  });

  it('limita ao valor máximo', () => {
    expect(digitsToCents('99999999999999')).toBe(999_999_999);
  });
});

describe('CurrencyInput', () => {
  it('digitar um dígito no fim desloca a máscara', () => {
    render(<Harness initial="15" />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.value).toBe('R$ 15,00');
    fireEvent.change(input, { target: { value: 'R$ 15,007' } });
    expect(input.value).toBe('R$ 150,07');
    expect(screen.getByTestId('value').textContent).toBe('150.07');
  });

  it('com allowZero, zero digitado é diferente de vazio, e dá para apagar', () => {
    render(<Harness allowZero />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    const change = (value: string) => fireEvent.change(input, { target: { value } });
    const state = () => [input.value, screen.getByTestId('value').textContent];
    expect(state()).toEqual(['', '']);
    change('0');
    expect(state()).toEqual(['R$ 0,00', '0']);
    change('R$ 0,005');
    expect(state()).toEqual(['R$ 0,05', '0.05']);
    change('R$ 0,0');
    expect(state()).toEqual(['R$ 0,00', '0']);
    change('R$ 0,0');
    expect(state()).toEqual(['', '']);
  });

  it('apagar o último caractere remove o último dígito', () => {
    render(<Harness initial="15" />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'R$ 15,0' } });
    expect(input.value).toBe('R$ 1,50');
  });

  it('colar um valor formatado funciona', () => {
    render(<Harness />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1.234,56' } });
    expect(input.value).toBe('R$ 1.234,56');
    expect(screen.getByTestId('value').textContent).toBe('1234.56');
  });

  it('apagar tudo deixa vazio', () => {
    render(<Harness initial="15" />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    expect(input.value).toBe('');
    expect(screen.getByTestId('value').textContent).toBe('');
  });
});
