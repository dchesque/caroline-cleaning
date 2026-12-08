/**
 * A contract text edited by hand is no longer rebuilt from the form. `baseline` is the form the text was last
 * built from: taken at the FIRST manual edit and kept until the template is restored or the customer changes.
 * Taking it again on a later keystroke would hide a form change made in between.
 */
export function baselineOnTextEdit(isCustomText: boolean, baseline: string, form: unknown): string {
  return isCustomText ? baseline : JSON.stringify(form)
}

/** True when the form changed after the text became manual: what the customer signs may differ from what is stored. */
export function textIsBehindForm(isCustomText: boolean, baseline: string, form: unknown): boolean {
  return isCustomText && baseline !== JSON.stringify(form)
}
