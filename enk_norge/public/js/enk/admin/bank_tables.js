// Tabell over bankhendelser, brukt av banksiden og bankimporten.
import { data_table } from "./common.js";
import { esc, format_money, num, user_date } from "../format.js";

const TRANSACTION_STATUS = () => ({
	Unreconciled: [__("Ikke avstemt"), "orange"],
	Reconciled: [__("Avstemt"), "green"],
	Settled: [__("Avsluttet"), "green"],
	Pending: [__("Venter"), "gray"],
});

export function transactions_table(rows) {
	const status = TRANSACTION_STATUS();
	return data_table({
		caption: __("Bankhendelser"),
		columns: [
			{ label: __("Dato") },
			{ label: __("Beskrivelse"), primary: true },
			{ label: __("Beløp"), align: "end" },
			{ label: __("Status") },
		],
		rows: rows.map((row) => {
			const amount = num(row.deposit) - num(row.withdrawal);
			const [label, color] = status[row.status] || [row.status, "gray"];
			return [
				user_date(row.date),
				row.description || row.transaction_id || row.name,
				{ html: `<span class="${amount < 0 ? "enk-negative" : ""}">${esc(format_money(amount))}</span>` },
				{ html: `<span class="indicator-pill ${color} enk-status">${esc(label)}</span>` },
			];
		}),
	});
}
