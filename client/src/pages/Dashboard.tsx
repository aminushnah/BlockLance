import { Link } from "react-router-dom";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, Empty, ErrorNote, Kpi, Skeleton, Status } from "../components/ui";
import { useApp, useData } from "../context/AppContext";
import { day, eth, ethNum } from "../lib/format";

const tooltip = { background: "var(--card)", border: "1px solid var(--line)", color: "var(--ink)", borderRadius: 8 };
const grid = <CartesianGrid stroke="var(--line)" vertical={false} />;

export default function Dashboard() {
  const { user } = useApp();
  const { data, error } = useData("/dashboard");
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Skeleton rows={4} />;
  const client = user.activeRole === "CLIENT";
  const t = data.totals;
  const months = data.months.map((m: any) => ({ ...m, escrowed: ethNum(m.escrowedWei), released: ethNum(m.releasedWei) }));
  const pct = data.milestones.total ? Math.round((100 * data.milestones.approved) / data.milestones.total) : 0;
  const isNew = !data.contracts.length && !data.proposals.total && !t.openJobs && t.releasedWei === "0";

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Active contracts" value={t.activeContracts} />
        <Kpi label="Locked in escrow" value={eth(t.lockedWei)} />
        <Kpi label={client ? "Total released" : "Total earned"} value={eth(t.releasedWei)} />
        {client ? <Kpi label="Open jobs" value={t.openJobs} /> : <Kpi label="Client rating" value={t.rating ? `${t.rating.toFixed(1)} / 5` : "—"} note={t.rating ? undefined : "No reviews yet"} />}
      </div>

      {isNew && (
        <Empty title={client ? "Post your first job" : "Find your first job"}
          hint={client ? "Your escrow and proposal charts fill in as you hire." : "Your earnings and delivery charts fill in as you work."}
          action={<Link className="link" to={client ? "/post-job" : "/jobs"}>{client ? "Post a job" : "Browse open jobs"}</Link>} />
      )}

      {client ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="ETH escrowed vs. released · 6 months" className="lg:col-span-3">
            <ResponsiveContainer height={260}>
              <AreaChart data={months}>
                {grid}<XAxis dataKey="month" /><YAxis /><Tooltip contentStyle={tooltip} /><Legend />
                <Area name="Escrowed (ETH)" dataKey="escrowed" stackId="a" stroke="var(--chart-1)" fill="var(--chart-1)" />
                <Area name="Released (ETH)" dataKey="released" stackId="a" stroke="var(--chart-edge)" fill="var(--chart-2)" />
              </AreaChart>
            </ResponsiveContainer>
          </Card>
          <Card title="Milestone completion">
            <div className="relative">
              <ResponsiveContainer height={220}>
                <PieChart>
                  <Pie dataKey="v" innerRadius={65} outerRadius={90} stroke="none" startAngle={90} endAngle={-270}
                    data={data.milestones.total ? [{ name: "Approved", v: data.milestones.approved }, { name: "Remaining", v: data.milestones.total - data.milestones.approved }] : [{ name: "No milestones", v: 1 }]}>
                    <Cell fill={data.milestones.total ? "var(--chart-1)" : "var(--line)"} /><Cell fill="var(--chart-2)" />
                  </Pie>
                  <Tooltip contentStyle={tooltip} />
                </PieChart>
              </ResponsiveContainer>
              <p className="num pointer-events-none absolute inset-0 grid place-items-center text-2xl font-semibold">{pct}%</p>
            </div>
            <p className="num text-center text-xs text-muted">{data.milestones.approved} of {data.milestones.total} approved</p>
          </Card>
          <Card title="Proposal conversion" className="lg:col-span-2">
            <ResponsiveContainer height={240}>
              <BarChart data={[{ stage: "Received", n: data.proposals.total }, { stage: "Pending", n: data.proposals.pending }, { stage: "Accepted", n: data.proposals.accepted }, { stage: "Declined", n: data.proposals.rejected }]}>
                {grid}<XAxis dataKey="stage" /><YAxis allowDecimals={false} /><Tooltip contentStyle={tooltip} />
                <Bar dataKey="n" name="Proposals" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Monthly ETH earnings" className="lg:col-span-3">
            <ResponsiveContainer height={260}>
              <BarChart data={months}>
                {grid}<XAxis dataKey="month" /><YAxis /><Tooltip contentStyle={tooltip} />
                <Bar dataKey="released" name="Earned (ETH)" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
          <Spark title="On-time delivery" value={t.onTime === null ? "—" : `${t.onTime}%`} data={months} dataKey="onTime" />
          <Spark title="Client rating" value={t.rating ? t.rating.toFixed(1) : "—"} data={months} dataKey="rating" />
          <Card title="Bid-to-hire ratio">
            <p className="num text-3xl font-semibold">{data.proposals.accepted ? `${(data.proposals.total / data.proposals.accepted).toFixed(1)} : 1` : "—"}</p>
            <p className="num mt-2 text-sm text-muted">{data.proposals.accepted} hired from {data.proposals.total} bids</p>
          </Card>
        </div>
      )}

      <Card title="Active contracts">
        {!data.contracts.length ? <Empty title="No active contracts" hint="A contract starts when a client accepts a bid and funds escrow." /> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr>{["Contract", "Status", "Total", "Released", "Deadline"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
              <tbody>
                {data.contracts.map((c: any) => (
                  <tr key={c.id} className="hover:bg-tint">
                    <td className="td"><Link className="link" to={`/contracts/${c.id}`}>{c.title}</Link></td>
                    <td className="td"><Status value={c.status} /></td>
                    <td className="td num">{eth(c.totalWei)}</td>
                    <td className="td num">{eth(c.releasedWei)}</td>
                    <td className="td num">{day(c.deadline)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Spark({ title, value, data, dataKey }: { title: string; value: string; data: any[]; dataKey: string }) {
  return (
    <Card title={title}>
      <p className="num text-3xl font-semibold">{value}</p>
      <ResponsiveContainer height={70}>
        <LineChart data={data}>
          <Tooltip contentStyle={tooltip} labelFormatter={(i) => data[Number(i)]?.month} />
          <Line dataKey={dataKey} name={title} stroke="var(--chart-1)" strokeWidth={2} connectNulls dot={{ r: 2 }} />
        </LineChart>
      </ResponsiveContainer>
    </Card>
  );
}
