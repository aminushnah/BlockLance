import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, RefreshCw } from "lucide-react";
import { Button, Card, ChainLink, Empty, ErrorNote, Field, Skeleton, Status } from "../components/ui";
import { useApp, useData } from "../context/AppContext";
import { download } from "../lib/api";
import { eth, mask, when } from "../lib/format";

const NONE = { search: "", project: "", status: "", from: "", to: "" };

export default function Ledger() {
  const { user, run } = useApp();
  const [f, setF] = useState(NONE);
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data, error, reload } = useData(`/ledger?${query}`, user.prefs.ledgerAutoSync);
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value });

  return (
    <div className="space-y-4">
      {data?.stale && (
        <div role="alert" className="rounded-xl border border-amber-600 bg-amber-100 p-3 text-sm font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Cached data: the network indexer is temporarily unreachable. Last synced <span className="num">{when(data.lastSyncedAt)}</span>.
        </div>
      )}
      <Card title="Payment volume timeline (ETH)">
        <ResponsiveContainer height={230}>
          <BarChart data={data?.timeline ?? []}>
            <CartesianGrid stroke="var(--line)" vertical={false} /><XAxis dataKey="day" /><YAxis />
            <Tooltip cursor={{ fill: "var(--tint)" }} contentStyle={{ background: "var(--card)", border: "1px solid var(--line)", color: "var(--ink)" }} /><Legend />
            <Bar dataKey="CONFIRMED" stackId="a" fill="var(--chart-1)" />
            <Bar dataKey="PENDING" stackId="a" fill="var(--chart-2)" />
            <Bar dataKey="FAILED" stackId="a" fill="#b91c1c" />
          </BarChart>
        </ResponsiveContainer>
      </Card>

      <Card>
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
          <Field label="Search"><input className="input" value={f.search} onChange={set("search")} placeholder="Hash, address, type" /></Field>
          <Field label="Project"><select className="input" value={f.project} onChange={set("project")}><option value="">All projects</option>{data?.projects.map((p: string) => <option key={p}>{p}</option>)}</select></Field>
          <Field label="Status"><select className="input" value={f.status} onChange={set("status")}><option value="">All statuses</option><option>PENDING</option><option>CONFIRMED</option><option>FAILED</option></select></Field>
          <Field label="From"><input className="input num" type="date" value={f.from} onChange={set("from")} /></Field>
          <Field label="To"><input className="input num" type="date" value={f.to} onChange={set("to")} /></Field>
        </div>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => setF(NONE)}>Reset filters</Button>
          <Button variant="secondary" onClick={reload}><RefreshCw size={14} /> Refresh</Button>
          <Button onClick={() => run(() => download(`/ledger.csv?${query}`, "blocklance-ledger.csv"))}><Download size={14} /> Export CSV</Button>
        </div>
      </Card>

      <ErrorNote>{error}</ErrorNote>
      {!data && !error && <Skeleton />}
      {data && (!data.rows.length ? (
        <Empty title={query ? "No transactions match these filters" : "No transactions yet"} hint="Escrow locks, releases and refunds are listed here."
          action={query ? <Button onClick={() => setF(NONE)}>Reset filters</Button> : undefined} />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px]">
              <thead><tr>{["Date", "Status", "Type", "Project", "Amount", "From", "To", "Transaction"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <tr key={r._id} className="hover:bg-tint">
                    <td className="td num">{when(r.at)}</td>
                    <td className="td"><Status value={r.status} /></td>
                    <td className="td num">{r.kind}</td>
                    <td className="td">{r.project || "—"}</td>
                    <td className="td num">{eth(r.amountWei)}</td>
                    <td className="td num">{r.from ? mask(r.from) : "—"}</td>
                    <td className="td num">{r.to ? mask(r.to) : "—"}</td>
                    <td className="td"><ChainLink hash={r.txHash} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
    </div>
  );
}
