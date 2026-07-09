interface FieldProps {
  label: string;
  children: React.ReactNode;
  full?: boolean;
}

export function Field({ label, children, full = false }: FieldProps) {
  return (
    <label className={full ? "field full" : "field"}>
      <span>{label}</span>
      {children}
    </label>
  );
}
