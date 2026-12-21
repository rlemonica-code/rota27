// Sincronização do casal pelo Firebase Realtime Database (REST + EventSource, sem SDK).
// Funciona sem internet: tudo grava no iPhone primeiro e sobe quando der. Vale a mudança mais nova.

export class Estado {
  constructor(guarda, chave = 'estado') {
    this.guarda = guarda; this.chave = chave; this.ouvintes = [];
    const lido = JSON.parse(guarda.getItem(chave) || '{}');
    this.itens = lido.itens || {}; this.fila = new Set(lido.fila || []);
  }
  le(k) { return this.itens[k]?.v ?? null; }
  grava(k, v) {
    this.itens[k] = { v, t: Math.max(Date.now(), (this.itens[k]?.t || 0) + 1) };
    this.fila.add(k); this._salva(k, false);
  }
  recebe(k, item) {
    if ((this.itens[k]?.t || 0) >= item.t) return false;
    this.itens[k] = item; this.fila.delete(k); this._salva(k, true); return true;
  }
  subiu(k, t) { if (this.itens[k]?.t === t) { this.fila.delete(k); this._disco(); } }
  _disco() { this.guarda.setItem(this.chave, JSON.stringify({ itens: this.itens, fila: [...this.fila] })); }
  _salva(k, remoto) { this._disco(); this.ouvintes.forEach((f) => f(k, remoto)); }
}

// Transforma um evento do Firebase em [tipo, id, valor].
export function achata(caminho, dados, junta = false) {
  const p = caminho.split('/').filter(Boolean);
  if (junta) return Object.entries(dados || {}).flatMap(([k, v]) => achata([...p, ...k.split('/')].join('/'), v));
  if (p.length === 2) return [[p[0], p[1], dados]];
  if (p.length === 1) return Object.entries(dados || {}).map(([id, v]) => [p[0], id, v]);
  return Object.entries(dados || {}).flatMap(([tipo, o]) => Object.entries(o || {}).map(([id, v]) => [tipo, id, v]));
}

export class Sync {
  constructor({ url, cofre, estado, eu, aoMover, aoStatus }) {
    Object.assign(this, { url: url.replace(/\/$/, ''), cofre, estado, eu, aoMover, aoStatus });
    this.pronto = false; this.subindo = false; this.falhas = 0;
    estado.ouvintes.push((k, remoto) => { if (!remoto) this.sobe(); });
  }
  _end(resto = '') { return `${this.url}/salas/${this.cofre.sala}${resto}.json`; }
  liga() {
    this.desliga(); this.aoStatus('ligando');
    const f = (this.fonte = new EventSource(this._end()));
    const trata = (junta) => async (ev) => {
      const { path, data } = JSON.parse(ev.data);
      for (const [tipo, id, v] of achata(path, data, junta)) await this._chega(tipo, id, v);
      if (f !== this.fonte) return;
      this.falhas = 0; this.pronto = true; this.aoStatus('ligado'); this.sobe();
    };
    f.addEventListener('put', trata(false));
    f.addEventListener('patch', trata(true));
    f.addEventListener('cancel', () => { this.desliga(); this.aoStatus('recusado'); });
    f.onerror = () => {
      if (f !== this.fonte) return;
      this.desliga(); this.aoStatus('sem conexão');
      this.volta = setTimeout(() => this.liga(), Math.min(60000, 2000 * 2 ** this.falhas++));
    };
  }
  desliga() { clearTimeout(this.volta); this.fonte?.close(); this.fonte = null; this.pronto = false; }
  async _chega(tipo, id, v) {
    if (typeof v !== 'string') { if (tipo === 'p' && v === null) this.aoMover(id, null); return; }
    try {
      const o = await this.cofre.abre(v, tipo);
      if (tipo === 'e') this.estado.recebe(o.k, { v: o.v, t: o.t });
      if (tipo === 'p' && id !== this.eu) this.aoMover(id, o);
    } catch { /* escrito com outro código: ignora */ }
  }
  async sobe() {
    if (!this.pronto || this.subindo) return;
    this.subindo = true;
    try {
      for (const k of [...this.estado.fila]) {
        const { v, t } = this.estado.itens[k];
        await this._poe(`/e/${await this.cofre.apelido(k)}`, await this.cofre.fecha({ k, v, t }, 'e'));
        this.estado.subiu(k, t);
      }
    } catch { this.aoStatus('sem conexão'); } finally { this.subindo = false; }
  }
  async posicao(pos) {
    if (!this.pronto) return;
    try { await this._poe(`/p/${this.eu}`, pos && await this.cofre.fecha(pos, 'p')); } catch { /* a próxima vai */ }
  }
  async _poe(caminho, valor) {
    const r = await fetch(`${this._end(caminho)}?print=silent`, { method: 'PUT', body: JSON.stringify(valor) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  }
}
