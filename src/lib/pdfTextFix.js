// html2canvas (behind every PDF here) finds the text baseline with a tiny probe image it adds to the page. The app's
// base styles make images blocks, so the probe reads too low and ALL text is drawn a few pixels down: through table
// rows, across underlined headings and into the signature. This puts only the probe back inline while a PDF is drawn.
export async function withPdfTextFix(draw) {
  const style = document.createElement("style");
  style.textContent = 'body > div > img[width="1"][height="1"] { display: inline !important; }';
  document.head.appendChild(style);
  try {
    return await draw();
  } finally {
    style.remove();
  }
}
