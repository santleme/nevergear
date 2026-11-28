import { describe, expect, it } from 'vitest';
import { criarDiretor } from '../scripts/capture/coreografia/diretor';

describe('diretor', () => {
  it('fires due actions in timestamp order when one frame crosses several deadlines', () => {
    const diretor = criarDiretor();
    const calls: string[] = [];
    diretor.agendar(300, () => calls.push('300'));
    diretor.agendar(100, () => calls.push('100'));
    diretor.agendar(200, () => calls.push('200'));

    diretor.passo(99);
    expect(calls).toEqual([]);

    diretor.passo(300);
    expect(calls).toEqual(['100', '200', '300']);
  });

  it('keeps registration order inside the same timestamp', () => {
    const diretor = criarDiretor();
    const calls: string[] = [];
    diretor.agendar(100, () => calls.push('first'));
    diretor.agendar(100, () => calls.push('second'));
    diretor.agendar(100, () => calls.push('third'));

    diretor.passo(100);

    expect(calls).toEqual(['first', 'second', 'third']);
  });

  it('fires each scheduled action only once', () => {
    const diretor = criarDiretor();
    let calls = 0;
    diretor.agendar(100, () => {
      calls += 1;
    });

    diretor.passo(100);
    diretor.passo(100);
    diretor.passo(150);

    expect(calls).toBe(1);
  });

  it('calls segurar down at the start and up at the end', () => {
    const diretor = criarDiretor();
    const calls: string[] = [];
    diretor.segurar(
      100,
      180,
      () => calls.push('down'),
      () => calls.push('up'),
    );

    diretor.passo(99);
    expect(calls).toEqual([]);
    diretor.passo(100);
    expect(calls).toEqual(['down']);
    diretor.passo(179);
    expect(calls).toEqual(['down']);
    diretor.passo(180);
    expect(calls).toEqual(['down', 'up']);
  });

  it('keeps down before up when one frame crosses the whole hold', () => {
    const diretor = criarDiretor();
    const calls: string[] = [];
    diretor.segurar(
      100,
      180,
      () => calls.push('down'),
      () => calls.push('up'),
    );

    diretor.passo(200);

    expect(calls).toEqual(['down', 'up']);
  });

  it('fires an action scheduled in the past on the next passo, never synchronously', () => {
    const diretor = criarDiretor();
    const calls: string[] = [];

    diretor.passo(100);
    diretor.agendar(50, () => calls.push('late'));
    expect(calls).toEqual([]);

    diretor.passo(101);
    expect(calls).toEqual(['late']);
  });

  it('does not re-enter actions scheduled by another action in the same passo', () => {
    const diretor = criarDiretor();
    const calls: string[] = [];
    diretor.agendar(100, () => {
      calls.push('outer');
      diretor.agendar(90, () => calls.push('late nested'));
      diretor.agendar(100, () => calls.push('same-time nested'));
    });

    diretor.passo(100);
    expect(calls).toEqual(['outer']);

    diretor.passo(101);
    expect(calls).toEqual(['outer', 'late nested', 'same-time nested']);
  });
});
