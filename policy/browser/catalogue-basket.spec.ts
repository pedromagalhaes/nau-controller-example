import { expect, test, type Page } from '@playwright/test'

function catalogue(page: Page) {
  const basket = page.getByRole('region', { name: 'Basket', exact: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  async function totals(subtotal: string, discount: string, total: string) {
    const text = (await basket.innerText()).replace(/\s+/g, '').replaceAll(':', '')
    expect(text).toContain('Subtotal€' + subtotal)
    expect(text).toContain('Discount€' + discount)
    expect(text).toContain('Total€' + total)
  }
  return { basket, button, totals }
}

test('applies the discount across products and preserves the basket during search', async ({
  page,
}) => {
  await page.goto('/')
  const { basket, button, totals } = catalogue(page)
  await expect(basket).toContainText('Your basket is empty.')
  await totals('0.00', '0.00', '0.00')
  await button('Add Ink pen').click()
  await button('Add Ink pen').click()
  await totals('4.00', '0.00', '4.00')
  await button('Add Graph paper').click()
  await totals('7.00', '0.70', '6.30')
  await page.getByRole('searchbox').fill('coffee')
  await expect(page.getByText('No products found.', { exact: true })).toBeVisible()
  await totals('7.00', '0.70', '6.30')
  await button('Clear search').click()
  await totals('7.00', '0.70', '6.30')
  await button('Decrease Graph paper').click()
  await expect(basket).not.toContainText('Graph paper')
  await totals('4.00', '0.00', '4.00')
})

test('caps quantities, restores controls and resets the basket', async ({ page }) => {
  await page.goto('/')
  const { basket, button, totals } = catalogue(page)
  const add = button('Add Pocket notebook')
  const increase = button('Increase Pocket notebook')
  await add.click()
  for (let i = 1; i < 9; i++) await increase.click()
  await expect(add).toBeDisabled()
  await expect(increase).toBeDisabled()
  await totals('45.00', '4.50', '40.50')
  await button('Decrease Pocket notebook').click()
  await expect(add).toBeEnabled()
  await expect(increase).toBeEnabled()
  await totals('40.00', '4.00', '36.00')
  await button('Empty basket').click()
  await expect(basket).toContainText('Your basket is empty.')
  await expect(increase).toHaveCount(0)
  await totals('0.00', '0.00', '0.00')
})
