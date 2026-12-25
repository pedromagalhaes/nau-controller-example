import { expect, test } from '@playwright/test'

test('the catalogue search hint returns after clearing the query', async ({ page }) => {
  await page.goto('/')
  const search = page.getByRole('searchbox', { name: 'Search the catalogue', exact: true })
  await expect(page.getByText('Search the catalogue', { exact: true })).toBeVisible()
  await expect(search).toHaveAttribute('placeholder', 'Try Ink pen')
  await expect(search).toHaveValue('')
  await search.fill('ink')
  await expect(search).toHaveValue('ink')
  await expect(page.getByRole('listitem')).toHaveText(['Ink pen'])
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(search).toHaveValue('')
  await expect(search).toHaveAttribute('placeholder', 'Try Ink pen')
  await expect(page.getByRole('listitem')).toHaveText(['Pocket notebook', 'Graph paper', 'Ink pen'])
})
