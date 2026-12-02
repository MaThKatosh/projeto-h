import { expect, test } from "@playwright/test";

// Comprovante provisório: aparece quando a conta tem lançamento.
test("comprovante de pagamento: lançamentos, pagamento e aviso de não fiscal", async ({ page, context }) => {
  await page.goto("/entrar");
  await page.locator('input[name="username"]').fill("recepcao");
  await page.locator('input[name="password"]').fill("teste123");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/mapa/);

  // reserva nova: sem lançamento, sem comprovante
  await page.goto("/reservas/nova");
  await page.getByRole("button", { name: "+ Novo hóspede" }).click();
  await page.locator('input[name="g_fullName"]').fill("Comprovante da Silva");
  await page.locator("button").filter({ hasText: /livre/ }).first().click();
  await page.getByRole("button", { name: /Confirmar reserva|Criar reserva|Reservar/ }).first().click();
  await expect(page).toHaveURL(/\/reservas\/[0-9a-f-]{36}/);
  await expect(page.getByText("Nenhum lançamento ainda.")).toBeVisible();
  const link = page.getByRole("link", { name: "Comprovante" });
  await expect(link).toHaveCount(0);
  const url = page.url().split("?")[0];
  await page.goto(`${url}/comprovante`);
  await expect(page.getByText("Ainda não há lançamento na conta.", { exact: false })).toBeVisible();

  // pagamento adiantado: o comprovante aparece
  await page.goto(url);
  await page.getByRole("button", { name: /Receber pagamento/ }).click();
  await page.getByRole("button", { name: /Dinheiro/ }).first().click();
  await page.getByLabel("Valor (R$)").fill("50,00");
  await page.getByRole("button", { name: "Registrar pagamento" }).click();
  const [paper] = await Promise.all([context.waitForEvent("page"), link.click()]);
  await expect(paper.getByText("Não substitui a nota fiscal", { exact: false })).toBeVisible();
  await expect(paper.getByText("Comprovante da Silva")).toBeVisible();
  await expect(paper.getByText("Total pago")).toBeVisible();
  await expect(paper.getByText("Crédito do hóspede")).toBeVisible();
  await expect(paper.getByText("R$ 50,00").first()).toBeVisible();

  // com cobrança, mostra o que falta
  await page.getByRole("button", { name: "+ Lançar cobrança" }).click();
  await page.getByLabel(/Descri/).fill("Lavagem de roupa");
  await page.getByLabel(/Valor un/).fill("80,00");
  await page.getByRole("button", { name: "Lançar cobrança", exact: true }).last().click();
  await expect(page.getByText("Lavagem de roupa").first()).toBeVisible();
  await paper.reload();
  await expect(paper.getByText("Falta pagar")).toBeVisible();
  await expect(paper.getByText("R$ 30,00")).toBeVisible();
  await paper.setViewportSize({ width: 375, height: 800 });
  expect(await paper.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await paper.setViewportSize({ width: 1000, height: 900 });
  await paper.emulateMedia({ media: "print" });
  expect(await paper.locator("table").first().evaluate((t) => parseFloat(getComputedStyle(t).fontSize))).toBeGreaterThan(12);
  await paper.screenshot({ path: "test-results/comprovante.png", fullPage: true });
});
