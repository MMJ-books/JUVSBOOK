// Reçu PDF (pdf-lib : pur JavaScript, sans fichier de police à embarquer). Généré seulement pour un paiement confirmé.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export const receiptNumber = (ref) => `REC-${String(ref).replace(/^JB-/, "")}`;

export async function buildReceipt({ order, payment, shop }) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 595]);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const violet = rgb(0.486, 0.361, 1), ink = rgb(0.1, 0.1, 0.2), grey = rgb(0.4, 0.4, 0.5);
  page.drawRectangle({ x: 0, y: 515, width: 420, height: 80, color: violet });
  page.drawText(shop.name, { x: 32, y: 552, size: 22, font: bold, color: rgb(1, 1, 1) });
  page.drawText(shop.slogan, { x: 32, y: 530, size: 11, font: reg, color: rgb(0.95, 0.93, 1) });
  page.drawText("REÇU DE PAIEMENT", { x: 32, y: 480, size: 16, font: bold, color: ink });
  const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const date = new Date(payment.paidAt);
  const rows = [
    ["Reçu n°", receiptNumber(order.ref)], ["Commande n°", order.ref],
    ["Date", date.toISOString().slice(0, 10) + " " + date.toISOString().slice(11, 16) + " UTC"],
    ["Client", order.name], ["Livre", order.title],
    ["Prix payé", `${fmt(payment.amount)} ${payment.currency === "XOF" ? "FCFA" : payment.currency}`],
    ["Devise", payment.currency], ["Réf. transaction", payment.transId], ["Réf. opérateur", payment.operatorId || "-"],
  ];
  let y = 445;
  for (const [k, v] of rows) {
    page.drawText(k, { x: 32, y, size: 10, font: reg, color: grey });
    const text = String(v);
    // retour à la ligne simple pour les titres longs
    const maxW = 230; let line = "", yy = y;
    for (const w of text.split(" ")) {
      const t = line ? line + " " + w : w;
      if (bold.widthOfTextAtSize(t, 11) > maxW && line) { page.drawText(line, { x: 160, y: yy, size: 11, font: bold, color: ink }); yy -= 14; line = w; } else line = t;
    }
    page.drawText(line, { x: 160, y: yy, size: 11, font: bold, color: ink });
    y = yy - 26;
  }
  page.drawRectangle({ x: 32, y: y - 8, width: 90, height: 28, color: rgb(0.86, 0.97, 0.9) });
  page.drawText("PAYÉ", { x: 52, y: y + 2, size: 13, font: bold, color: rgb(0.1, 0.5, 0.3) });
  page.drawText(`Merci de ta confiance. Une question ? WhatsApp ${shop.whatsapp}`, { x: 32, y: 40, size: 9, font: reg, color: grey });
  return doc.save();
}
