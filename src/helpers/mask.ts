export function maskAccountNumber(accountNumber?: string | null) {
  return accountNumber ? `******${accountNumber.slice(-4)}` : accountNumber;
}

export function maskCaseAccounts(record: any) {
  for (const caze of [record, record?.case].flat()) {
    if (!caze) continue;

    if (caze.paymentAccount) caze.paymentAccount = maskAccountNumber(caze.paymentAccount);

    for (const guarantor of caze.guarantors ?? []) {
      if (guarantor.accountNumber) guarantor.accountNumber = maskAccountNumber(guarantor.accountNumber);
    }
  }

  return record;
}
