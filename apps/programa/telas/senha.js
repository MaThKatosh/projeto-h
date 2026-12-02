const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const criar = q.get("modo") === "criar";
$("r").hidden = !criar;
$("t").textContent = criar ? "Guarde esta senha em lugar seguro. Sem ela, ninguém consegue abrir as cópias: nem o suporte." : "Esta cópia foi feita com senha. Digite a senha daquela época.";
const erro = (t) => {
  $("e").textContent = t || "";
  $("e").hidden = !t;
};
erro(q.get("erro"));
$("c").onclick = () => window.close();
$("f").onsubmit = (e) => {
  e.preventDefault();
  const s = $("s1").value;
  if (criar && s.length < 8) return erro("A senha precisa ter pelo menos 8 caracteres.");
  if (criar && s !== $("s2").value) return erro("As senhas não são iguais.");
  if (s) window.programa.senhaCopia(s);
};
