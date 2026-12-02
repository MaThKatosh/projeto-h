document.getElementById("m").textContent = new URLSearchParams(location.search).get("m") || "Erro desconhecido.";
document.getElementById("t").onclick = () => window.programa.tentar();
document.getElementById("s").onclick = () => window.programa.trocar();
