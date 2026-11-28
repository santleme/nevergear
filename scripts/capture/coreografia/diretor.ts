export interface Diretor {
  /** Runs `fn` once when a passo reaches `atMs`; ties run in registration order. */
  agendar(atMs: number, fn: () => void): void;
  /** Calls `down` at `de` and `up` at `ate`. */
  segurar(de: number, ate: number, down: () => void, up: () => void): void;
  /**
   * Evaluates pending work for one frame. Actions due now are collected before any callback runs,
   * so an action scheduled late (including by another action) waits for the next passo.
   */
  passo(nowMs: number): void;
}

interface Agendamento {
  atMs: number;
  ordem: number;
  fn: () => void;
}

function exigirTempoFinito(atMs: number): void {
  if (!Number.isFinite(atMs)) throw new Error(`diretor recebeu tempo não finito: ${atMs}`);
}

/** A tiny ordered timeline for choreography; deterministic ordering matters more than cleverness here. */
export function criarDiretor(): Diretor {
  const pendentes: Agendamento[] = [];
  let ordem = 0;

  function agendar(atMs: number, fn: () => void): void {
    exigirTempoFinito(atMs);
    const agendamento = { atMs, ordem, fn };
    ordem += 1;
    const indice = pendentes.findIndex(
      (pendente) => pendente.atMs > atMs || (pendente.atMs === atMs && pendente.ordem > agendamento.ordem),
    );
    if (indice === -1) pendentes.push(agendamento);
    else pendentes.splice(indice, 0, agendamento);
  }

  return {
    agendar,
    segurar(de, ate, down, up) {
      agendar(de, down);
      agendar(ate, up);
    },
    passo(nowMs) {
      exigirTempoFinito(nowMs);
      const vencidos: Agendamento[] = [];
      while (pendentes[0] !== undefined && pendentes[0].atMs <= nowMs) vencidos.push(pendentes.shift()!);
      for (const vencido of vencidos) vencido.fn();
    },
  };
}
