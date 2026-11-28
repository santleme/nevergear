import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ffmpegPath = require('ffmpeg-static');

const FPS = 60;
const LARGURA = 1280;
const ALTURA = 720;
const ORCAMENTO_MP4_BYTES = 5_000_000;
const ORCAMENTO_WEBM_BYTES = 3_000_000;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const videosDir = path.join(root, 'public', 'palco');

function uso() {
  return 'Uso: node scripts/montar.mjs <clipe> [--contato] [--somente-contato] [--config=<caminho-edicao.mjs>]';
}

function numeroFfmpeg(valor) {
  return valor
    .toFixed(9)
    .replace(/\.?(0+)$/, '')
    .replace(/\.$/, '');
}

function formatoBytes(bytes) {
  return `${bytes} B (${(bytes / 1_000_000).toFixed(2)} MB)`;
}

function formatoSegundos(segundos) {
  return `${segundos.toFixed(2)} s`;
}

function erroConfig(clipe, mensagem) {
  return new Error(`edicao.mjs › ${clipe}: ${mensagem}`);
}

function validarNomeClipe(clipe) {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(clipe)) {
    throw new Error(`Nome de clipe inválido "${clipe}". Use letras, números, hífen ou sublinhado.`);
  }
}

export function validarEdicao(configuracao, clipe) {
  validarNomeClipe(clipe);
  if (!configuracao || typeof configuracao !== 'object' || Array.isArray(configuracao)) {
    throw new Error('edicao.mjs precisa exportar um objeto de curadoria.');
  }
  if (!Object.hasOwn(configuracao, clipe)) {
    const disponiveis = Object.keys(configuracao).sort().join(', ') || 'nenhum';
    throw new Error(`Clipe "${clipe}" não existe em edicao.mjs. Disponíveis: ${disponiveis}.`);
  }

  const bruto = configuracao[clipe];
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) {
    throw erroConfig(clipe, 'a entrada precisa ser um objeto.');
  }
  if (typeof bruto.fonte !== 'string' || bruto.fonte.trim() === '') {
    throw erroConfig(clipe, 'campo "fonte" precisa ser uma string não vazia.');
  }
  if (!Array.isArray(bruto.segmentos) || bruto.segmentos.length === 0) {
    throw erroConfig(clipe, 'campo "segmentos" precisa ser uma lista não vazia.');
  }

  const segmentos = bruto.segmentos.map((segmento, indice) => {
    const onde = `segmentos[${indice}]`;
    if (!segmento || typeof segmento !== 'object' || Array.isArray(segmento)) {
      throw erroConfig(clipe, `${onde} precisa ser um objeto.`);
    }
    for (const campo of ['de', 'ate']) {
      if (!Number.isInteger(segmento[campo]) || segmento[campo] < 0) {
        throw erroConfig(clipe, `${onde}.${campo} precisa ser um inteiro maior ou igual a zero.`);
      }
    }
    if (segmento.de > segmento.ate) {
      throw erroConfig(clipe, `${onde}: de (${segmento.de}) não pode ser maior que ate (${segmento.ate}).`);
    }
    const velocidade = segmento.velocidade ?? 1;
    if (typeof velocidade !== 'number' || !Number.isFinite(velocidade) || velocidade <= 0) {
      throw erroConfig(clipe, `${onde}.velocidade precisa ser um número finito maior que zero.`);
    }
    const quadrosFonte = segmento.ate - segmento.de + 1;
    return {
      de: segmento.de,
      ate: segmento.ate,
      velocidade,
      quadrosFonte,
      duracaoS: quadrosFonte / (FPS * velocidade),
    };
  });

  if (typeof bruto.loopCruzadoS !== 'number' || !Number.isFinite(bruto.loopCruzadoS) || bruto.loopCruzadoS <= 0) {
    throw erroConfig(clipe, 'campo "loopCruzadoS" precisa ser um número finito maior que zero.');
  }
  if (bruto.posterQuadro !== undefined && (!Number.isInteger(bruto.posterQuadro) || bruto.posterQuadro < 0)) {
    throw erroConfig(clipe, 'campo "posterQuadro" precisa ser um inteiro maior ou igual a zero.');
  }

  const duracaoMontagemS = segmentos.reduce((total, segmento) => total + segmento.duracaoS, 0);
  if (duracaoMontagemS <= bruto.loopCruzadoS * 2) {
    throw erroConfig(
      clipe,
      `a montagem (${formatoSegundos(duracaoMontagemS)}) precisa ser mais longa que duas vezes o loop cruzado (${formatoSegundos(
        bruto.loopCruzadoS * 2,
      )}).`,
    );
  }

  return {
    fonte: bruto.fonte,
    segmentos,
    loopCruzadoS: bruto.loopCruzadoS,
    posterQuadro: bruto.posterQuadro ?? segmentos[0].de,
    duracaoMontagemS,
    duracaoFinalS: duracaoMontagemS - bruto.loopCruzadoS,
    xfadeOffsetS: duracaoMontagemS - bruto.loopCruzadoS * 2,
  };
}

export function construirFilterGraph(config) {
  const partes = [];
  const saidasSegmentos = [];

  // Os cortes são por número de quadro porque a curadoria fala em posições inclusivas da
  // sequência; end_frame é exclusivo no ffmpeg, por isso recebe ate + 1. Cada segmento tem o
  // PTS zerado e só então é retimado, antes do concat — requisito para os tempos ficarem
  // contínuos quando segmentos de velocidades diferentes se encontram.

  config.segmentos.forEach((segmento, indice) => {
    const saida = `s${indice}`;
    partes.push(
      `[0:v]trim=start_frame=${segmento.de}:end_frame=${segmento.ate + 1},` +
        `setpts=(PTS-STARTPTS)/${numeroFfmpeg(segmento.velocidade)},fps=${FPS}[${saida}]`,
    );
    saidasSegmentos.push(`[${saida}]`);
  });

  const loop = numeroFfmpeg(config.loopCruzadoS);
  const offset = numeroFfmpeg(config.xfadeOffsetS);
  partes.push(`${saidasSegmentos.join('')}concat=n=${config.segmentos.length}:v=1:a=0,fps=${FPS}[base]`);
  partes.push('[base]split=2[corpoFonte][cabecaFonte]');

  // Loop circular clássico: o corpo começa depois da cabeça e inclui a cauda; a cabeça original
  // entra como segundo fluxo do xfade no instante em que a cauda começa. O resultado perde um
  // loopCruzadoS de duração, mas o último quadro da cabeça encadeia exatamente no primeiro do
  // corpo quando o player recomeça.
  partes.push(`[corpoFonte]trim=start=${loop},setpts=PTS-STARTPTS,fps=${FPS}[corpo]`);
  partes.push(`[cabecaFonte]trim=duration=${loop},setpts=PTS-STARTPTS,fps=${FPS}[cabeca]`);
  partes.push(
    `[corpo][cabeca]xfade=transition=fade:duration=${loop}:offset=${offset},` +
      `eq=saturation=1.12:contrast=1.05,scale=${LARGURA}:${ALTURA},fps=${FPS},format=yuv420p[out]`,
  );
  return partes.join(';');
}

function examinarSequencia(fonteAbs, clipe) {
  if (!existsSync(fonteAbs)) {
    throw erroConfig(clipe, `a pasta da sequência não existe: ${path.relative(root, fonteAbs) || fonteAbs}`);
  }
  const numeros = readdirSync(fonteAbs)
    .map((nome) => /^frame-(\d{5,})\.png$/.exec(nome)?.[1])
    .filter((numero) => numero !== undefined)
    .map(Number)
    .sort((a, b) => a - b);

  if (numeros.length === 0) {
    throw erroConfig(clipe, `nenhum frame-*.png encontrado em ${fonteAbs}.`);
  }
  for (let indice = 1; indice < numeros.length; indice += 1) {
    if (numeros[indice] !== numeros[indice - 1] + 1) {
      throw erroConfig(
        clipe,
        `a sequência tem um buraco entre frame-${String(numeros[indice - 1]).padStart(5, '0')}.png e frame-${String(
          numeros[indice],
        ).padStart(5, '0')}.png.`,
      );
    }
  }
  return {
    quantidade: numeros.length,
    primeiroNumero: numeros[0],
    ultimoNumero: numeros[numeros.length - 1],
  };
}

function validarQuadrosNaSequencia(config, sequencia, clipe) {
  const ultimoQuadro = sequencia.quantidade - 1;
  config.segmentos.forEach((segmento, indice) => {
    if (segmento.ate > ultimoQuadro) {
      throw erroConfig(
        clipe,
        `segmentos[${indice}] termina no quadro ${segmento.ate}, mas a sequência só tem ${sequencia.quantidade} quadros (última posição ${ultimoQuadro}).`,
      );
    }
  });
  if (config.posterQuadro > ultimoQuadro) {
    throw erroConfig(
      clipe,
      `posterQuadro ${config.posterQuadro} não existe; a sequência só tem ${sequencia.quantidade} quadros (última posição ${ultimoQuadro}).`,
    );
  }
}

function executarFfmpeg(args, descricao) {
  const resultado = spawnSync(ffmpegPath, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  if (resultado.error) throw resultado.error;
  if (resultado.status !== 0) {
    const stderr = resultado.stderr?.trim();
    const stdout = resultado.stdout?.trim();
    throw new Error(
      `${descricao} falhou com código ${resultado.status}.\n${stderr || stdout || '(ffmpeg não imprimiu erro)'}`,
    );
  }
}

function medirDuracaoS(caminho) {
  const resultado = spawnSync(ffmpegPath, ['-hide_banner', '-i', caminho], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  });
  const texto = `${resultado.stdout ?? ''}\n${resultado.stderr ?? ''}`;
  const duracao = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(texto);
  if (!duracao) return null;
  return Number(duracao[1]) * 3600 + Number(duracao[2]) * 60 + Number(duracao[3]);
}

function relatarVideo(caminho, rotulo, orcamentoBytes) {
  const bytes = statSync(caminho).size;
  const duracao = medirDuracaoS(caminho);
  const duracaoTexto = duracao === null ? 'duração não lida' : formatoSegundos(duracao);
  console.log(`${rotulo}: ${path.relative(root, caminho)} — ${formatoBytes(bytes)}, ${duracaoTexto}`);
  if (bytes > orcamentoBytes) {
    console.log(`AVISO: ${rotulo} passa do orçamento (${formatoBytes(bytes)} > ${formatoBytes(orcamentoBytes)}).`);
  }
}

function argumentosEntrada(fonteAbs, sequencia) {
  return [
    '-framerate',
    String(FPS),
    '-start_number',
    String(sequencia.primeiroNumero),
    '-i',
    path.join(fonteAbs, 'frame-%05d.png'),
  ];
}

function codificarMp4(fonteAbs, sequencia, filterGraph, saida) {
  executarFfmpeg(
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      ...argumentosEntrada(fonteAbs, sequencia),
      '-filter_complex',
      filterGraph,
      '-map',
      '[out]',
      '-an',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '22',
      '-preset',
      'slow',
      '-movflags',
      '+faststart',
      saida,
    ],
    'codificação mp4',
  );
}

function codificarWebm(fonteAbs, sequencia, filterGraph, saida) {
  executarFfmpeg(
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      ...argumentosEntrada(fonteAbs, sequencia),
      '-filter_complex',
      filterGraph,
      '-map',
      '[out]',
      '-an',
      '-c:v',
      'libvpx-vp9',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '32',
      '-b:v',
      '0',
      '-deadline',
      'good',
      '-cpu-used',
      '2',
      saida,
    ],
    'codificação webm',
  );
}

function extrairPoster(fonteAbs, sequencia, posterQuadro, saida) {
  executarFfmpeg(
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      ...argumentosEntrada(fonteAbs, sequencia),
      '-vf',
      `select='eq(n,${posterQuadro})',eq=saturation=1.12:contrast=1.05,scale=${LARGURA}:${ALTURA}`,
      '-frames:v',
      '1',
      '-q:v',
      '4',
      saida,
    ],
    'extração do poster',
  );
  if (!existsSync(saida) || statSync(saida).size === 0) {
    throw new Error(`extração do poster terminou sem produzir ${saida}.`);
  }
}

function tempoAss(segundos) {
  const centésimos = Math.max(0, Math.round(segundos * 100));
  const cs = centésimos % 100;
  const totalSegundos = Math.floor(centésimos / 100);
  const s = totalSegundos % 60;
  const totalMinutos = Math.floor(totalSegundos / 60);
  const m = totalMinutos % 60;
  const h = Math.floor(totalMinutos / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function gerarAssContato(quantidadeQuadros) {
  const eventos = [];
  for (let quadro = 0; quadro < quantidadeQuadros; quadro += 30) {
    const inicio = quadro / FPS;
    eventos.push(`Dialogue: 0,${tempoAss(inicio)},${tempoAss(inicio + 0.49)},Default,,0,0,0,,${quadro}`);
  }

  return `[Script Info]
ScriptType: v4.00+
PlayResX: 320
PlayResY: 180
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,18,&H00FFFFFF,&H000000FF,&H00000000,&H88000000,-1,0,0,0,100,100,0,0,1,2,0,7,6,6,4,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${eventos.join('\n')}
`;
}

function gerarContato(fonteAbs, sequencia, saida) {
  // O binário ffmpeg-static 7.0.2 não traz drawtext (verificado em `-filters`), mas traz libass.
  // As legendas numeradas são geradas num ASS temporário e queimadas antes do tile.
  const amostras = Math.ceil(sequencia.quantidade / 30);
  const linhas = Math.ceil(amostras / 6);
  const assPath = path.join(root, `.montar-contato-${process.pid}-${Date.now()}.ass`);
  writeFileSync(assPath, gerarAssContato(sequencia.quantidade), 'utf8');

  try {
    executarFfmpeg(
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        ...argumentosEntrada(fonteAbs, sequencia),
        '-vf',
        `select='not(mod(n,30))',scale=320:180,ass=${assPath},tile=6x${linhas}`,
        '-frames:v',
        '1',
        '-q:v',
        '4',
        saida,
      ],
      'folha de contato',
    );
  } finally {
    rmSync(assPath, { force: true });
  }

  if (!existsSync(saida) || statSync(saida).size === 0) {
    throw new Error(`a folha de contato terminou sem produzir ${saida}.`);
  }
}

function parseArgs(argv) {
  const args = { contato: false, somenteContato: false, clipe: null, config: null };
  for (const arg of argv) {
    if (arg === '--contato') args.contato = true;
    else if (arg === '--somente-contato') args.somenteContato = true;
    else if (arg === '--help' || arg === '-h') args.ajuda = true;
    else if (arg.startsWith('--config=')) args.config = arg.slice('--config='.length);
    else if (arg.startsWith('--')) throw new Error(`Flag desconhecida: ${arg}. ${uso()}`);
    else if (args.clipe !== null) throw new Error(`Clipe duplicado "${arg}". ${uso()}`);
    else args.clipe = arg;
  }
  if (args.ajuda) return args;
  if (!args.clipe) throw new Error(`Clipe não informado. ${uso()}`);
  return args;
}

function resumoSegmentos(config) {
  return config.segmentos
    .map((segmento) => {
      const velocidade = segmento.velocidade === 1 ? '' : ` @ ${segmento.velocidade}×`;
      return `${segmento.de}–${segmento.ate}${velocidade} (${formatoSegundos(segmento.duracaoS)})`;
    })
    .join(' + ');
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.ajuda) {
    console.log(uso());
    return;
  }

  const edicaoPath = args.config
    ? path.resolve(process.cwd(), args.config)
    : path.join(root, 'scripts', 'capture', 'edicao.mjs');
  const { default: edicao } = await import(pathToFileURL(edicaoPath).href);

  const config = validarEdicao(edicao, args.clipe);
  const fonteAbs = path.resolve(root, config.fonte);
  const sequencia = examinarSequencia(fonteAbs, args.clipe);
  validarQuadrosNaSequencia(config, sequencia, args.clipe);

  console.log(
    `Clipe ${args.clipe}: ${sequencia.quantidade} quadros em ${path.relative(root, fonteAbs)}; segmentos ${resumoSegmentos(
      config,
    )}.`,
  );
  console.log(
    `Montagem ${formatoSegundos(config.duracaoMontagemS)}; loop final esperado ${formatoSegundos(
      config.duracaoFinalS,
    )} (xfade ${formatoSegundos(config.loopCruzadoS)}, offset ${formatoSegundos(config.xfadeOffsetS)}).`,
  );

  if (args.contato || args.somenteContato) {
    const contato = path.join(fonteAbs, 'contato.jpg');
    gerarContato(fonteAbs, sequencia, contato);
    console.log(`contato.jpg: ${path.relative(root, contato)} — ${formatoBytes(statSync(contato).size)}`);
  }
  if (args.somenteContato) return;

  mkdirSync(videosDir, { recursive: true });
  const mp4 = path.join(videosDir, `${args.clipe}.mp4`);
  const webm = path.join(videosDir, `${args.clipe}.webm`);
  const poster = path.join(videosDir, `${args.clipe}.jpg`);
  const filterGraph = construirFilterGraph(config);

  console.log('Codificando mp4 h264…');
  codificarMp4(fonteAbs, sequencia, filterGraph, mp4);
  relatarVideo(mp4, 'mp4', ORCAMENTO_MP4_BYTES);

  console.log('Codificando webm vp9…');
  codificarWebm(fonteAbs, sequencia, filterGraph, webm);
  relatarVideo(webm, 'webm', ORCAMENTO_WEBM_BYTES);

  console.log(`Extraindo poster do quadro ${config.posterQuadro}…`);
  extrairPoster(fonteAbs, sequencia, config.posterQuadro, poster);
  console.log(`poster: ${path.relative(root, poster)} — ${formatoBytes(statSync(poster).size)}`);
}

const executandoComoCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (executandoComoCli) {
  main().catch((erro) => {
    console.error(erro instanceof Error ? erro.message : erro);
    process.exitCode = 1;
  });
}
