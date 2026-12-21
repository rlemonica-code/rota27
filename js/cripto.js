// O código da viagem gera duas coisas: a chave que abre os dados e o nome da sala.
// O servidor só vê a sala e textos embaralhados.

const te = new TextEncoder(), td = new TextDecoder();
export const b64 = (u8) => { let s = ''; for (const x of u8) s += String.fromCharCode(x); return btoa(s); };
export const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const hex = (u8) => [...u8].map((x) => x.toString(16).padStart(2, '0')).join('');

export const limpaCodigo = (c) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

export async function abreCofre(codigo) {
  const base = await crypto.subtle.importKey('raw', te.encode(limpaCodigo(codigo)), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('rota27/v1'), iterations: 310000 }, base, 640));
  return cofreDeBits(bits);
}

export async function cofreDeBits(bits) {
  const aes = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const mac = await crypto.subtle.importKey('raw', bits.slice(32, 64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return {
    bits, sala: hex(bits.slice(64, 80)),
    async fecha(obj, rotulo) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(rotulo) }, aes, te.encode(JSON.stringify(obj)));
      return `${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async abre(txt, rotulo) {
      const [iv, ct] = txt.split('.').map(deB64);
      return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: te.encode(rotulo) }, aes, ct)));
    },
    async apelido(chave) { return hex(new Uint8Array(await crypto.subtle.sign('HMAC', mac, te.encode(chave))).slice(0, 16)); }
  };
}
