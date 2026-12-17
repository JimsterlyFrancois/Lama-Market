export default function StaffNav({ access }) {
  const role = access?.level;
  const allowed = [
    { id: "staff-orders", label: "Commandes", roles: ["admin", "manager", "cashier", "fulfillment"] },
    { id: "staff-stock", label: "Inventaire", roles: ["admin", "manager", "inventory"] },
    { id: "staff-payments", label: "Paiements", roles: ["admin", "manager", "cashier"] },
    { id: "staff-catalog", label: "Catalogue", roles: ["catalog_editor"] },
  ].filter(item => item.roles.includes(role));

  if (!allowed.length) return null;

  return (
    <nav className="staff-workspace-nav" aria-label="Vos espaces de travail">
      {allowed.map(item => (
        <a key={item.id} href={`#${item.id}`}>
          {item.label}
        </a>
      ))}
    </nav>
  );
}
