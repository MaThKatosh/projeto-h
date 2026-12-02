// Atualizações sem reinstalar. Cada versão fica numa pasta própria
// (versoes/1.2.3) e só vale se a assinatura e TODOS os arquivos conferirem.
const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const VERSAO = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const TAMANHO_MAX = 600e6;
const PRECISA_INSTALADOR = "Esta versão mudou o programa por dentro e precisa do instalador novo, só desta vez.";

function compara(a, b) {
  const x = String(a).split(".").map(Number);
  const y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

class Atualizador {
  constructor({ base, instalada, log = () => {} }) {
    this.base = base;
    this.dir = path.join(base, "versoes");
    this.file = path.join(this.dir, "estado.json");
    this.instalada = instalada;
    this.log = log;
  }

  get estado() {
    try { return JSON.parse(fs.readFileSync(this.file, "utf8")); } catch { return {}; }
  }
  set estado(v) {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.file + ".novo", JSON.stringify(v, null, 2));
    fs.renameSync(this.file + ".novo", this.file);
  }
  pasta(v) {
    return path.join(this.dir, v);
  }

  // Confere a assinatura e cada arquivo. Devolve o manifesto ou dá erro.
  confere(dir) {
    const bruto = fs.readFileSync(path.join(dir, "manifesto.json"));
    const assinatura = Buffer.from(fs.readFileSync(path.join(dir, "manifesto.sig"), "utf8"), "base64");
    const chave = crypto.createPublicKey(fs.readFileSync(path.join(__dirname, "chave-publica.txt")));
    if (!crypto.verify(null, bruto, chave, assinatura)) throw new Error("Esta atualização não é verdadeira (assinatura não confere).");
    const m = JSON.parse(bruto.toString("utf8"));
    if (!VERSAO.test(m.versao) || !VERSAO.test(m.minInstalador)) throw new Error("Atualização inválida.");
    const vistos = new Set();
    const anda = (rel) => {
      for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) anda(r);
        else if (!e.isFile()) throw new Error("Atualização inválida.");
        else if (r !== "manifesto.json" && r !== "manifesto.sig") {
          const h = crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, r))).digest("hex");
          if (m.arquivos[r] !== h) throw new Error("A atualização está incompleta ou foi alterada.");
          vistos.add(r);
        }
      }
    };
    anda("");
    if (vistos.size !== Object.keys(m.arquivos).length) throw new Error("A atualização está incompleta ou foi alterada.");
    return m;
  }

  // Ao abrir: devolve a pasta da versão a usar, ou null (a do instalador).
  escolhe() {
    try {
      let e = this.estado;
      if (e.pendente) {
        const nova = e.pendente;
        delete e.pendente;
        if (compara(nova, e.atual ?? this.instalada) > 0 && compara(nova, this.instalada) > 0) e = { ...e, anterior: e.atual ?? null, atual: nova, confirmada: false, tentativas: 0 };
        this.estado = e;
      }
      if (!e.atual) return null;
      // instalador mais novo que a atualização: vale o instalador
      if (compara(e.atual, this.instalada) <= 0) {
        this.estado = { ruins: e.ruins, restaurar: e.restaurar };
        return null;
      }
      if (!e.confirmada) {
        if ((e.tentativas ?? 0) >= 2) {
          this.volta("não abriu");
          e = this.estado;
          if (!e.atual) return null;
        } else {
          e.tentativas = (e.tentativas ?? 0) + 1;
          this.estado = e;
        }
      }
      if (this.confere(this.pasta(e.atual)).versao !== e.atual) throw new Error("versão trocada");
      return this.pasta(e.atual);
    } catch (err) {
      console.error(err);
      try { this.volta(String(err)); } catch { return null; /* sem permissão: usa a do instalador */ }
      return this.escolhe();
    }
  }

  // A versão nova falhou: volta para a anterior e pede para repor os dados.
  volta(motivo) {
    const e = this.estado;
    if (!e.atual) return;
    const naoConfirmada = !e.confirmada;
    let copia = null;
    if (naoConfirmada) {
      try {
        const cfg = JSON.parse(fs.readFileSync(path.join(this.base, "motor.json"), "utf8"));
        if (cfg.copiaAtualizacao?.para === e.atual) copia = cfg.copiaAtualizacao.zip;
      } catch { /* sem banco neste computador */ }
    }
    const anterior = e.anterior && e.anterior !== e.atual && fs.existsSync(this.pasta(e.anterior)) ? e.anterior : null;
    this.estado = { atual: anterior, anterior: null, confirmada: true, ruins: naoConfirmada ? [...new Set([...(e.ruins ?? []), e.atual])] : e.ruins, falha: { versao: e.atual, motivo: String(motivo).slice(0, 300) }, restaurar: copia ?? e.restaurar };
  }

  // Abriu direito: passa a ser a versão boa e apaga as velhas.
  confirma() {
    const e = this.estado;
    if (!e.atual || e.confirmada) return;
    this.estado = { ...e, confirmada: true, tentativas: 0 };
    for (const v of fs.readdirSync(this.dir)) {
      if (VERSAO.test(v) && v !== e.atual && v !== e.anterior && v !== e.pendente) fs.rmSync(this.pasta(v), { recursive: true, force: true });
    }
  }

  // Abre o pacote, confere e deixa pronto para a próxima abertura.
  async prepara(arquivo, emUso) {
    const tmp = path.join(this.dir, "conferindo");
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    try {
      await new Promise((ok, fail) => execFile(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-xf", arquivo, "-C", tmp], { windowsHide: true, timeout: 600000 }, (err) => (err ? fail(new Error("Este arquivo não é uma atualização do sistema.")) : ok())));
      if (!fs.existsSync(path.join(tmp, "manifesto.json"))) throw new Error("Este arquivo não é uma atualização do sistema.");
      const m = this.confere(tmp);
      if (compara(m.versao, emUso) <= 0) throw new Error(`Você já tem a versão ${emUso}, igual ou mais nova.`);
      if (compara(m.minInstalador, this.instalada) > 0) throw new Error(PRECISA_INSTALADOR);
      const destino = this.pasta(m.versao);
      fs.rmSync(destino, { recursive: true, force: true });
      fs.renameSync(tmp, destino);
      const e = this.estado;
      this.estado = { ...e, pendente: m.versao, ruins: (e.ruins ?? []).filter((v) => v !== m.versao) };
      return m.versao;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  // Há versão nova na internet? Baixa e prepara. Devolve a versão ou null.
  async procura(fonte, emUso) {
    const r = await fetch(fonte, { signal: AbortSignal.timeout(20000), redirect: "follow" });
    if (!r.ok) throw new Error("Não consegui falar com o endereço das atualizações.");
    const info = await r.json();
    if (!VERSAO.test(info.versao) || compara(info.versao, emUso) <= 0) return null;
    const e = this.estado;
    if (e.pendente === info.versao) return info.versao;
    if (e.ruins?.includes(info.versao)) return null;
    if (VERSAO.test(info.minInstalador) && compara(info.minInstalador, this.instalada) > 0) throw new Error(PRECISA_INSTALADOR);
    const url = new URL(info.arquivo, fonte);
    if (url.protocol !== "https:" && url.hostname !== "127.0.0.1") throw new Error("Endereço de atualização inseguro.");
    fs.mkdirSync(this.dir, { recursive: true });
    const alvo = path.join(this.dir, "baixando.zip");
    try {
      const d = await fetch(url, { signal: AbortSignal.timeout(1800000) });
      if (!d.ok || !d.body) throw new Error("Não consegui baixar a atualização.");
      const out = fs.createWriteStream(alvo);
      let n = 0;
      for await (const parte of d.body) {
        n += parte.length;
        if (n > TAMANHO_MAX) throw new Error("Atualização grande demais.");
        if (!out.write(parte)) await new Promise((ok) => out.once("drain", ok));
      }
      await new Promise((ok, fail) => out.end((err) => (err ? fail(err) : ok())));
      return await this.prepara(alvo, emUso);
    } finally {
      fs.rmSync(alvo, { force: true });
    }
  }
}

module.exports = { Atualizador, compara };
