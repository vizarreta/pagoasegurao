export function ExchangeHeading({ turn }: { turn: 'comercio' | 'cliente' }) {
  const first = turn === 'comercio';
  return (
    <header className="exchange-heading">
      <p>{first ? '1 de 2 · Comercio' : '2 de 2 · Cliente'}</p>
      <h2>{first ? 'Muestra este QR al cliente' : 'Muestra tu vale al comercio'}</h2>
      <p>{first ? 'Cuando confirme el monto, escanea el vale que aparecerá en su teléfono.'
        : 'Mantén el QR visible hasta que el comercio vea «Vale guardado».'}</p>
    </header>
  );
}
