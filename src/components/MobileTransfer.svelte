<script lang="ts">
  import { financeStore } from '../lib/store.svelte';
  import { currencyOptionsFor, currencySymbol, suggestedExchangeRate } from '../lib/currency';
  import { focusOnMount } from '../lib/focus';
  import SearchableDropdown from './SearchableDropdown.svelte';
  import { X } from 'lucide-svelte';

  /**
   * Moving money you already own is entered as a pair, like a card payment:
   * an expense where it leaves and income where it lands. Both categories skip
   * cash flow, so a move is never counted as spending or earning.
   *
   * - Convert: the two amounts are what actually changed hands, and the rate
   *   is derived from them rather than typed, so the books match the receipt.
   * - Transfer: the same amount and currency leave one account for another.
   */
  type Mode = 'convert' | 'transfer';

  let { mode: initialMode = 'convert', onClose }: { mode?: Mode; onClose: () => void } = $props();

  const CATEGORIES = {
    convert: { out: 'Convert Out', in: 'Convert In' },
    transfer: { out: 'To Own Acc', in: 'From Own Acc' },
  } as const;

  // svelte-ignore state_referenced_locally
  let mode = $state<Mode>(initialMode);
  let fromAccount = $state('');
  let toAccount = $state('');
  let fromAmountInput = $state('');
  let toAmountInput = $state('');
  let fromCurrency = $state('SGD');
  let toCurrency = $state('');
  let transferCurrency = $state('SGD');
  let transferRateInput = $state('1');
  let dateInput = $state(toDateInput(new Date()));
  let isSaving = $state(false);
  let error = $state('');

  const accountOptions = $derived(
    financeStore.accounts
      .filter((account) => !account.disabled)
      .map((account) => account.name)
      .sort((a, b) => a.localeCompare(b))
  );

  const currencyOptions = $derived(currencyOptionsFor(financeStore.transactions));

  // A conversion usually happens inside one multi-currency wallet, so the
  // destination follows the source until it is changed by hand.
  let toAccountTouched = $state(false);
  $effect.pre(() => {
    if (mode === 'convert' && !toAccountTouched) toAccount = fromAccount;
  });

  const fromAmount = $derived(Number.parseFloat(fromAmountInput));
  const toAmount = $derived(Number.parseFloat(toAmountInput));

  /** "1 SGD = 3.1530 MYR", once both amounts make sense. */
  const rateLabel = $derived.by(() => {
    if (!(fromAmount > 0) || !(toAmount > 0) || !toCurrency || fromCurrency === toCurrency) {
      return '';
    }
    const rate = toAmount / fromAmount;
    return `1 ${fromCurrency} = ${formatRate(rate)} ${toCurrency}  ·  1 ${toCurrency} = ${formatRate(1 / rate)} ${fromCurrency}`;
  });

  function formatRate(rate: number): string {
    return rate >= 100 ? rate.toFixed(2) : rate.toPrecision(5);
  }

  /** Amounts as they read in a note: no trailing zeros, e.g. 315.3 or 124509. */
  function plain(value: number): string {
    return String(Number(value.toFixed(2)));
  }

  function pad(value: number): string {
    return String(value).padStart(2, '0');
  }

  function toDateInput(date: Date): string {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function toDateRaw(date: Date): string {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.000000+08:00`;
  }

  /** The picked day, at the current time so same-day entries keep their order. */
  function entryDate(): Date {
    const [year, month, day] = dateInput.split('-').map(Number);
    const date = new Date();
    date.setFullYear(year, month - 1, day);
    return date;
  }

  function setTransferCurrency(code: string) {
    transferCurrency = code;
    transferRateInput = suggestedExchangeRate(code, financeStore.transactions);
  }

  /**
   * Stored rates are "units per 1 SGD". Both sides must convert to the same
   * SGD value, so the pair nets to zero in SGD reports.
   */
  function conversionRates(): { out: number; in: number } | string {
    if (fromCurrency === 'SGD') return { out: 1, in: toAmount / fromAmount };
    if (toCurrency === 'SGD') return { out: fromAmount / toAmount, in: 1 };

    // Neither side is SGD: anchor the source on its latest known rate.
    const outRate = Number.parseFloat(suggestedExchangeRate(fromCurrency, financeStore.transactions));
    if (!(outRate > 0)) {
      return `No SGD rate is known for ${fromCurrency} yet. Record one ${fromCurrency} entry first.`;
    }
    return { out: outRate, in: toAmount / (fromAmount / outRate) };
  }

  function close() {
    if (isSaving) return;
    onClose();
  }

  function setMode(next: Mode) {
    mode = next;
    error = '';
    toAccountTouched = false;
    if (next === 'transfer' && toAccount === fromAccount) toAccount = '';
  }

  async function handleSave() {
    if (!fromAccount) {
      error = 'Choose the account the money leaves.';
      return;
    }
    if (!toAccount) {
      error = 'Choose the account the money goes to.';
      return;
    }
    if (!dateInput) {
      error = 'Choose a date.';
      return;
    }

    const categories = CATEGORIES[mode];
    for (const label of [categories.out, categories.in]) {
      if (!financeStore.categories.some((category) => category.label === label)) {
        error = `Add the "${label}" category in Settings first.`;
        return;
      }
    }

    const date = entryDate();
    const shared = { date, dateRaw: toDateRaw(date), statement: '', tripName: '' };
    let outEntry;
    let inEntry;

    if (mode === 'convert') {
      if (!(fromAmount > 0)) {
        error = 'Enter the amount you converted.';
        return;
      }
      if (!(toAmount > 0)) {
        error = 'Enter the amount you received.';
        return;
      }
      if (!toCurrency) {
        error = 'Choose the currency you received.';
        return;
      }
      if (fromCurrency === toCurrency) {
        error = 'Pick two different currencies, or use Transfer instead.';
        return;
      }
      const rates = conversionRates();
      if (typeof rates === 'string') {
        error = rates;
        return;
      }

      const sameAccount = fromAccount === toAccount;
      outEntry = {
        ...shared,
        note: `Convert To ${plain(toAmount)} ${toCurrency}${sameAccount ? '' : ` - To ${toAccount}`}`,
        value: fromAmount,
        currencyCode: fromCurrency,
        exchangeRate: rates.out,
        category: categories.out,
        accountName: fromAccount,
      };
      inEntry = {
        ...shared,
        note: `Convert From ${plain(fromAmount)} ${fromCurrency}${sameAccount ? '' : ` - From ${fromAccount}`}`,
        value: toAmount,
        currencyCode: toCurrency,
        exchangeRate: rates.in,
        category: categories.in,
        accountName: toAccount,
      };
    } else {
      const rate = Number.parseFloat(transferRateInput);
      if (fromAccount === toAccount) {
        error = 'Pick two different accounts.';
        return;
      }
      if (!(fromAmount > 0)) {
        error = 'Enter a valid amount.';
        return;
      }
      if (!(rate > 0)) {
        error = 'Enter a valid exchange rate.';
        return;
      }

      const amount = { value: fromAmount, currencyCode: transferCurrency, exchangeRate: rate };
      outEntry = {
        ...shared,
        ...amount,
        note: `Transfer To ${toAccount}`,
        category: categories.out,
        accountName: fromAccount,
      };
      inEntry = {
        ...shared,
        ...amount,
        note: `Transfer From ${fromAccount}`,
        category: categories.in,
        accountName: toAccount,
      };
    }

    isSaving = true;
    error = '';
    try {
      const saved = await financeStore.createTransaction(outEntry);
      try {
        await financeStore.createTransaction(inEntry);
      } catch (err) {
        // Never leave half a move behind: the money would vanish from one
        // account without arriving in the other.
        await financeStore.deleteTransaction(saved.id).catch(() => {});
        throw err;
      }
      onClose();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Failed to save.';
    } finally {
      isSaving = false;
    }
  }
</script>

<div class="fixed inset-0 z-50 flex flex-col bg-surface">
  <div
    class="flex items-center justify-between border-b border-gray-100 px-5 pb-4"
    style="padding-top: calc(env(safe-area-inset-top, 0px) + 1rem);"
  >
    <h2 class="text-lg font-bold text-gray-900">
      {mode === 'convert' ? 'Currency Conversion' : 'Transfer Between Accounts'}
    </h2>
    <button
      type="button"
      onclick={close}
      class="rounded-full p-2 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
      aria-label="Close"
    >
      <X size={20} />
    </button>
  </div>

  <div class="flex-1 space-y-5 overflow-y-auto px-5 py-5">
    <div class="flex rounded-2xl border border-gray-200 bg-surface p-1 text-sm font-semibold">
      {#each [{ id: 'convert', label: 'Convert Currency' }, { id: 'transfer', label: 'Transfer' }] as option (option.id)}
        <button
          type="button"
          onclick={() => setMode(option.id as Mode)}
          aria-pressed={mode === option.id}
          class="flex-1 rounded-xl py-2 transition-colors {mode === option.id
            ? 'bg-accent-600 text-white'
            : 'text-gray-500 active:bg-gray-50'}"
        >
          {option.label}
        </button>
      {/each}
    </div>

    <div>
      <span class="mb-1 block text-xs font-semibold text-gray-500">From account</span>
      <SearchableDropdown
        bind:value={fromAccount}
        options={accountOptions}
        clearable={false}
        placeholder="Search accounts..."
      />
    </div>

    <div>
      <span class="mb-1 block text-xs font-semibold text-gray-500">
        To account{mode === 'convert' ? ' (same account for an in-wallet conversion)' : ''}
      </span>
      <SearchableDropdown
        value={toAccount}
        options={accountOptions}
        clearable={false}
        placeholder="Search accounts..."
        onchange={(next) => {
          toAccount = next;
          toAccountTouched = true;
        }}
      />
    </div>

    {#if mode === 'convert'}
      <div>
        <label for="cv-from" class="mb-1 block text-xs font-semibold text-gray-500">You converted</label>
        <div class="grid grid-cols-[1fr_7rem] gap-2">
          <div class="relative">
            <span class="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base font-semibold text-gray-400">
              {currencySymbol(fromCurrency)}
            </span>
            <input
              id="cv-from"
              type="number"
              inputmode="decimal"
              step="0.01"
              min="0"
              placeholder="0.00"
              bind:value={fromAmountInput}
              use:focusOnMount
              class="w-full rounded-2xl border border-gray-200 bg-gray-50 py-3.5 pl-12 pr-3 text-xl font-bold text-gray-900 focus:border-accent-300 focus:outline-none focus:ring-2 focus:ring-accent-100"
            />
          </div>
          <SearchableDropdown
            bind:value={fromCurrency}
            options={currencyOptions}
            clearable={false}
            placeholder="Currency"
          />
        </div>
      </div>

      <div>
        <label for="cv-to" class="mb-1 block text-xs font-semibold text-gray-500">You received</label>
        <div class="grid grid-cols-[1fr_7rem] gap-2">
          <div class="relative">
            <span class="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base font-semibold text-gray-400">
              {toCurrency ? currencySymbol(toCurrency) : ''}
            </span>
            <input
              id="cv-to"
              type="number"
              inputmode="decimal"
              step="0.01"
              min="0"
              placeholder="0.00"
              bind:value={toAmountInput}
              class="w-full rounded-2xl border border-gray-200 bg-gray-50 py-3.5 pl-12 pr-3 text-xl font-bold text-gray-900 focus:border-accent-300 focus:outline-none focus:ring-2 focus:ring-accent-100"
            />
          </div>
          <SearchableDropdown
            bind:value={toCurrency}
            options={currencyOptions}
            clearable={false}
            placeholder="Currency"
          />
        </div>
      </div>

      <div class="rounded-2xl border border-accent-100 bg-accent-50 px-4 py-3">
        <p class="text-xs font-semibold text-accent-700">Exchange rate</p>
        <p class="mt-0.5 text-sm font-bold text-gray-900">
          {rateLabel || 'Worked out once both amounts and currencies are filled in.'}
        </p>
      </div>
    {:else}
      <div>
        <label for="tf-amount" class="mb-1 block text-xs font-semibold text-gray-500">Amount</label>
        <div class="grid grid-cols-[1fr_7rem] gap-2">
          <div class="relative">
            <span class="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base font-semibold text-gray-400">
              {currencySymbol(transferCurrency)}
            </span>
            <input
              id="tf-amount"
              type="number"
              inputmode="decimal"
              step="0.01"
              min="0"
              placeholder="0.00"
              bind:value={fromAmountInput}
              use:focusOnMount
              class="w-full rounded-2xl border border-gray-200 bg-gray-50 py-3.5 pl-12 pr-3 text-xl font-bold text-gray-900 focus:border-accent-300 focus:outline-none focus:ring-2 focus:ring-accent-100"
            />
          </div>
          <SearchableDropdown
            value={transferCurrency}
            options={currencyOptions}
            clearable={false}
            placeholder="Currency"
            onchange={setTransferCurrency}
          />
        </div>
      </div>

      {#if transferCurrency !== 'SGD'}
        <div>
          <label for="tf-rate" class="mb-1 block text-xs font-semibold text-gray-500">
            Exchange Rate ({transferCurrency} per SGD)
          </label>
          <input
            id="tf-rate"
            type="number"
            inputmode="decimal"
            step="0.0001"
            min="0"
            bind:value={transferRateInput}
            class="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm font-medium text-gray-700 focus:border-accent-300 focus:outline-none focus:ring-2 focus:ring-accent-100"
          />
        </div>
      {/if}
    {/if}

    <div>
      <label for="tf-date" class="mb-1 block text-xs font-semibold text-gray-500">Date</label>
      <input
        id="tf-date"
        type="date"
        bind:value={dateInput}
        class="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm font-medium text-gray-700 focus:border-accent-300 focus:outline-none focus:ring-2 focus:ring-accent-100"
      />
    </div>

    {#if fromAccount && toAccount}
      <div class="rounded-2xl border border-gray-100 bg-gray-50 p-4 text-xs text-gray-600">
        <p class="mb-2 font-semibold text-gray-500">This adds two entries</p>
        <p>
          <span class="font-bold text-rose-500">−</span>
          {fromAccount} · {CATEGORIES[mode].out}
          {#if mode === 'convert' && fromAmount > 0}· {plain(fromAmount)} {fromCurrency}{/if}
        </p>
        <p class="mt-1">
          <span class="font-bold text-emerald-600">+</span>
          {toAccount} · {CATEGORIES[mode].in}
          {#if mode === 'convert' && toAmount > 0 && toCurrency}· {plain(toAmount)} {toCurrency}{/if}
        </p>
      </div>
    {/if}

    {#if error}
      <p class="text-sm font-medium text-rose-500">{error}</p>
    {/if}
  </div>

  <div
    class="border-t border-gray-100 px-5 pt-4"
    style="padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 1rem);"
  >
    <button
      type="button"
      onclick={handleSave}
      disabled={isSaving}
      class="w-full rounded-2xl bg-accent-600 py-4 text-base font-bold text-white shadow-sm shadow-accent-200 transition-colors hover:bg-accent-500 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {isSaving ? 'Saving...' : mode === 'convert' ? 'Add Conversion' : 'Add Transfer'}
    </button>
  </div>
</div>
