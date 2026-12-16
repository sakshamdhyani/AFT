/** AFT's own user guide (docs/user in the repository); help links point here. */
export const USER_DOCS = 'https://github.com/sakshamdhyani/AFT/blob/main/docs/user';
export const docsUrl = (page: string, anchor?: string) => `${USER_DOCS}/${page}${anchor ? `#${anchor}` : ''}`;
