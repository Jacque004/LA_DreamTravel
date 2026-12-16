export class ProviderSearchError extends Error {
  readonly warning: string;

  constructor(warning: string, detail?: string) {
    super(detail ?? warning);
    this.name = 'ProviderSearchError';
    this.warning = warning;
  }
}

export class AllProvidersFailedError extends Error {
  readonly warnings: string[];

  constructor(warnings: string[]) {
    super("Aucun fournisseur n'a répondu");
    this.name = 'AllProvidersFailedError';
    this.warnings = warnings;
  }
}
