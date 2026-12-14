export function Shell({ brand, children }) {
  return (
    <div className="center">
      <div className="card">
        {brand.logo ? <img className="logo" src={brand.logo} alt="" /> : null}
        <h1 className="brand">{brand.name}</h1>
        {children}
      </div>
    </div>
  );
}
