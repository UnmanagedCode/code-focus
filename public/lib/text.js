// Display text shared by more than one surface of the page.

/** The cc-down line for the banner and the picker: the server's error already starts with "cc unreachable" when cc did not answer. */
export const ccDownText = (error) => (/^cc unreachable\b/i.test(error) ? error : `cc unreachable: ${error}`);
