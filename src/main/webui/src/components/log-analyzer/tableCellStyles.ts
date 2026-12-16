/**
 * Responsive long-text column: the cell takes whatever width the other columns leave and the
 * text is cut there with an ellipsis, so a wide monitor shows more of it and no fixed pixel
 * width is baked in.
 *
 * - `maxWidth: 0` stops the long text from widening the table (the cell is sized by the table,
 *   not by its content);
 * - `minWidth` keeps the column readable on narrow windows: the table then scrolls sideways
 *   inside its TableContainer instead of crushing the column.
 *
 * Give the other cells of the row `noWrapRowSx`, so they keep their natural width.
 */
export const fluidCellSx = { width: '100%', minWidth: 240, maxWidth: 0 } as const

/** One-line text cut with an ellipsis at the width of its container. */
export const ellipsisSx = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const

/** For a TableRow: its cells size to their content and never wrap. */
export const noWrapRowSx = { '& > td, & > th': { whiteSpace: 'nowrap' } } as const
