const $ = (id) => document.getElementById(id);
const existe = new URLSearchParams(location.search).get("existe");
const ver = (id) => {
  for (const x of ["opcoes", "f1", "f2"]) $(x).hidden = x !== id;
  $(id).querySelector("input")?.focus();
};
const erro = (id, t) => {
  $(id).textContent = t || "";
  $(id).hidden = !t;
};
if (existe) {
  $("senhas").hidden = true;
  $("t1").textContent = "Já há dados do hotel neste computador. Vamos continuar com eles.";
}
$("b1").onclick = () => ver("f1");
$("b2").onclick = () => ver("f2");
document.querySelectorAll(".volta").forEach((b) => (b.onclick = () => ver("opcoes")));
$("f1").onsubmit = async (e) => {
  e.preventDefault();
  if (!existe && $("s1").value.length < 8) return erro("e1", "A senha precisa ter pelo menos 8 caracteres.");
  if (!existe && $("s1").value !== $("s2").value) return erro("e1", "As senhas não são iguais.");
  const r = await window.programa.principal({ senha: $("s1").value, junto: $("junto").checked });
  if (r?.erro) erro("e1", r.erro);
};
$("f2").onsubmit = async (e) => {
  e.preventDefault();
  $("go").disabled = true;
  erro("e2");
  const r = await window.programa.conectar($("end").value);
  $("go").disabled = false;
  if (r?.erro) erro("e2", r.erro);
};
