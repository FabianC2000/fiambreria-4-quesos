/* ============================================================
   IMPORTADOR DE CATÁLOGO DESDE EXCEL

   Lee un .xlsx, valida fila por fila, muestra qué cambia contra el
   catálogo actual y genera el productos.js nuevo para descargar.

   Por qué descarga un archivo en lugar de guardar solo: el sitio es
   estático, no hay servidor donde escribir. El panel arma el archivo
   y vos lo reemplazás (o lo subís al repositorio, que republica
   solo). Eso está documentado en el acta como la alternativa de
   menor costo de las tres evaluadas.
   ============================================================ */
(function () {
  'use strict';

  /* Nombres de columna aceptados. Se compara sin tildes, sin
     mayúsculas y sin espacios, así que "Precio 100 g", "precio_100g"
     y "PRECIO 100G" entran todos por el mismo lado. */
  const COLUMNAS = {
    id:          ['id', 'codigo', 'código'],
    nombre:      ['nombre', 'producto', 'descripcion', 'descripción'],
    marca:       ['marca'],
    categoria:   ['categoria', 'categoría', 'rubro'],
    sub:         ['sub', 'subcategoria', 'subcategoría'],
    tipo:        ['tipo'],
    img:         ['img', 'imagen', 'foto', 'archivo'],
    destacado:   ['destacado'],
    etiqueta:    ['etiqueta', 'cartel'],
    antes:       ['antes', 'precioanterior', 'precio anterior'],
    semana:      ['semana', 'ofertasemana', 'oferta de la semana'],
    g100:        ['precio100g', 'precio 100 g', '100g', 'preciog100'],
    media:       ['preciomedia', 'media', 'mediabarra', 'media barra', 'preciomediabarra'],
    kg:          ['preciokg', 'kg', 'kilo', 'preciokilo'],
    u1:          ['preciou1', 'u1', 'unidad', 'preciounidad', 'precio1', 'precio1unidad'],
    u2:          ['preciou2', 'u2', 'llevando2', 'precio2', 'preciollevando2'],
    u6:          ['preciou6', 'u6', 'llevando6', 'precio6', 'preciollevando6']
  };

  const plano = (t) => (t === null || t === undefined ? '' : String(t))
    .toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[\s_.-]/g, '').trim();

  /* Devuelve {campo: nombreRealDeLaColumna} mirando el encabezado. */
  function mapearColumnas(encabezados) {
    const mapa = {};
    encabezados.forEach((titulo) => {
      const t = plano(titulo);
      for (const campo in COLUMNAS) {
        if (mapa[campo]) continue;
        if (COLUMNAS[campo].some((alias) => plano(alias) === t)) { mapa[campo] = titulo; break; }
      }
    });
    return mapa;
  }

  const SI = ['si', 'sí', 'x', 'true', 'verdadero', '1'];
  const esSi = (v) => SI.includes(plano(v));

  /* Acepta 1.290, 1290, "$ 1.290,50" y 1290.5 */
  function aNumero(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    const limpio = String(v).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
    const n = parseFloat(limpio);
    return isFinite(n) ? n : null;
  }

  /* ---------------------------------------------------------- */
  /* Validación: devuelve {productos, errores, avisos}           */
  /* ---------------------------------------------------------- */
  function validar(filas, mapa) {
    const errores = [];
    const avisos  = [];
    const productos = [];
    const idsVistos = new Set();

    /* Los identificadores llevan guion ('de-maquina', 'sin-alcohol') y
       plano() justamente borra los guiones. Hay que comparar en plano
       y después recuperar el id real, o se descartan subcategorías
       que estaban perfectamente bien escritas. */
    const catsValidas = new Map(FB.categorias.map((c) => [plano(c.id), c.id]));
    const subsPorCat = {};
    FB.categorias.forEach((c) => {
      subsPorCat[c.id] = new Map((c.subs || []).map((s) => [plano(s.id), s.id]));
    });

    const falta = ['nombre', 'categoria', 'tipo'].filter((c) => !mapa[c]);
    if (falta.length) {
      errores.push({ fila: '—', campo: 'encabezado',
        mensaje: `Faltan columnas obligatorias: ${falta.join(', ')}.` });
      return { productos, errores, avisos };
    }

    filas.forEach((fila, i) => {
      const nro = i + 2;                       /* +2: fila 1 es el encabezado */

      /* Una fila sin nada escrito no es un producto con errores: es
         una fila que Excel guardó porque tenía formato. Se la saltea,
         sin tocar la numeración, para que "fila 14" siga siendo la
         14 del Excel. */
      if (Object.values(fila).every((v) => String(v === null || v === undefined ? '' : v).trim() === '')) return;
      const val = (campo) => mapa[campo] ? fila[mapa[campo]] : undefined;
      const err = (campo, mensaje) => errores.push({ fila: nro, campo, mensaje });

      const nombre = String(val('nombre') || '').trim();
      if (!nombre) { err('nombre', 'Está vacío.'); return; }

      const categoria = catsValidas.get(plano(val('categoria')));
      if (!categoria) {
        err('categoria', `"${val('categoria')}" no existe. Las válidas son: ${[...catsValidas.values()].join(', ')}.`);
        return;
      }

      const tipo = plano(val('tipo'));
      if (tipo !== 'fiambre' && tipo !== 'unidad') {
        err('tipo', `"${val('tipo')}" no sirve. Escribí "fiambre" (se vende por peso) o "unidad".`);
        return;
      }

      const subPedida = plano(val('sub'));
      let sub = subPedida ? subsPorCat[categoria].get(subPedida) : '';
      if (subPedida && !sub) {
        const validas = [...subsPorCat[categoria].values()];
        avisos.push({ fila: nro, campo: 'sub',
          mensaje: `"${val('sub')}" no es una subcategoría de ${categoria}` +
                   (validas.length ? ` (las válidas son: ${validas.join(', ')})` : '') +
                   `; la fila entra sin subcategoría.` });
        sub = '';
      }

      /* Precios: cada tipo tiene su trío y los tres son obligatorios,
         porque la ficha del producto los muestra a los tres. */
      const claves = tipo === 'fiambre' ? ['g100', 'media', 'kg'] : ['u1', 'u2', 'u6'];
      const precios = {};
      let precioMal = false;
      claves.forEach((k) => {
        const n = aNumero(val(k));
        if (n === null) { err(k, `Falta el precio (columna ${k}).`); precioMal = true; }
        else if (n <= 0) { err(k, `El precio tiene que ser mayor que cero.`); precioMal = true; }
        else precios[k] = Math.round(n);
      });
      if (precioMal) return;

      const producto = { nombre, categoria, tipo, precios };

      const id = String(val('id') || '').trim();
      if (id) {
        if (idsVistos.has(id)) { err('id', `El código "${id}" está repetido en el Excel.`); return; }
        idsVistos.add(id);
        producto.id = id;
      }

      const marca = String(val('marca') || '').trim();
      if (marca) producto.marca = marca; else avisos.push({ fila: nro, campo: 'marca', mensaje: 'Sin marca.' });
      if (sub) producto.sub = sub;

      const img = String(val('img') || '').trim();
      producto.img = img || null;

      if (esSi(val('destacado'))) producto.destacado = true;
      const etiqueta = String(val('etiqueta') || '').trim();
      if (etiqueta) producto.etiqueta = etiqueta;

      const antes = aNumero(val('antes'));
      if (antes !== null) {
        const vigente = tipo === 'fiambre' ? precios.g100 : precios.u1;
        if (antes <= vigente) {
          err('antes', `El precio anterior (${antes}) no puede ser menor o igual al vigente (${vigente}): no sería una oferta.`);
          return;
        }
        producto.antes = Math.round(antes);
        if (esSi(val('semana'))) producto.semana = true;
      } else if (esSi(val('semana'))) {
        avisos.push({ fila: nro, campo: 'semana',
          mensaje: 'Marcada como oferta de la semana pero sin precio anterior; no se publica como oferta.' });
      }

      productos.push(producto);
    });

    return { productos, errores, avisos };
  }

  /* ---------------------------------------------------------- */
  /* Asignación de códigos y comparación con el catálogo actual  */
  /* ---------------------------------------------------------- */
  function asignarIds(productos) {
    /* Se reservan también los códigos del catálogo actual: si no, un
       producto nuevo podía heredar el código de uno dado de baja y el
       panel lo mostraba como modificación en vez de como alta. */
    const usados = new Set([
      ...productos.filter((p) => p.id).map((p) => p.id),
      ...(FB.productos || []).map((p) => p.id)
    ]);
    let n = 1;
    productos.forEach((p) => {
      if (p.id) return;
      while (usados.has('p' + String(n).padStart(2, '0'))) n++;
      p.id = 'p' + String(n).padStart(2, '0');
      usados.add(p.id);
    });
    return productos;
  }

  /* Compara por código; si el producto no tiene código previo, por
     nombre y marca, que es como lo reconoce una persona. */
  function comparar(nuevos) {
    const actuales = FB.productos || [];
    const porId = new Map(actuales.map((p) => [p.id, p]));
    const porNombre = new Map(actuales.map((p) => [plano(p.nombre) + '|' + plano(p.marca), p]));

    const altas = [], cambios = [], iguales = [];
    const tocados = new Set();

    nuevos.forEach((p) => {
      const previo = porId.get(p.id) || porNombre.get(plano(p.nombre) + '|' + plano(p.marca));
      if (!previo) { altas.push(p); return; }
      tocados.add(previo.id);
      const difs = diferencias(previo, p);
      if (difs.length) cambios.push({ previo, nuevo: p, difs });
      else iguales.push(p);
    });

    const ausentes = actuales.filter((p) => !tocados.has(p.id) &&
      !nuevos.some((n) => n.id === p.id));

    return { altas, cambios, iguales, ausentes };
  }

  function diferencias(a, b) {
    const d = [];
    const mirar = (campo, va, vb) => {
      const na = va === undefined || va === null ? '' : String(va);
      const nb = vb === undefined || vb === null ? '' : String(vb);
      if (na !== nb) d.push({ campo, antes: na || '—', ahora: nb || '—' });
    };
    mirar('nombre', a.nombre, b.nombre);
    mirar('marca', a.marca, b.marca);
    mirar('categoría', a.categoria, b.categoria);
    mirar('subcategoría', a.sub, b.sub);
    mirar('tipo', a.tipo, b.tipo);
    mirar('foto', a.img, b.img);
    mirar('etiqueta', a.etiqueta, b.etiqueta);
    mirar('destacado', a.destacado ? 'sí' : '', b.destacado ? 'sí' : '');
    mirar('precio anterior', a.antes, b.antes);
    ['g100', 'media', 'kg', 'u1', 'u2', 'u6'].forEach((k) => {
      mirar('precio ' + k, (a.precios || {})[k], (b.precios || {})[k]);
    });
    return d;
  }

  /* ---------------------------------------------------------- */
  /* Generación del archivo                                      */
  /* ---------------------------------------------------------- */
  const comillas = (t) => "'" + String(t).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

  function aLinea(p) {
    const campos = [`id:${comillas(p.id)}`, `nombre:${comillas(p.nombre)}`];
    if (p.marca) campos.push(`marca:${comillas(p.marca)}`);
    campos.push(`categoria:${comillas(p.categoria)}`);
    if (p.sub) campos.push(`sub:${comillas(p.sub)}`);
    campos.push(`tipo:${comillas(p.tipo)}`);

    const extra = [];
    extra.push(`img:${p.img ? comillas(p.img) : 'null'}`);
    if (p.destacado) extra.push('destacado:true');
    if (p.etiqueta) extra.push(`etiqueta:${comillas(p.etiqueta)}`);
    if (p.antes) extra.push(`antes:${p.antes}`);
    if (p.semana) extra.push('semana:true');

    const claves = p.tipo === 'fiambre' ? ['g100', 'media', 'kg'] : ['u1', 'u2', 'u6'];
    const precios = claves.map((k) => `${k}:${p.precios[k]}`).join(', ');

    return `  { ${campos.join(', ')},\n    ${extra.join(', ')},\n    precios:{ ${precios} } }`;
  }

  const MARCA_INICIO = '/* === INICIO CATALOGO';
  const MARCA_FIN    = '/* === FIN CATALOGO === */';

  /* Reemplaza el bloque del catálogo dentro del productos.js real,
     dejando intacto todo lo demás: datos de la empresa, categorías,
     sucursales, horarios y funciones. */
  function generarArchivo(textoOriginal, productos) {
    const i = textoOriginal.indexOf(MARCA_INICIO);
    const j = textoOriginal.indexOf(MARCA_FIN);
    if (i === -1 || j === -1 || j < i) {
      throw new Error('No encontré las marcas INICIO/FIN CATALOGO en productos.js. ' +
                      'Si las borraste, restaurá el archivo desde el repositorio.');
    }
    const hoy = new Date().toLocaleDateString('es-AR');
    const bloque =
`/* === INICIO CATALOGO — no borres esta línea ===
   Generado por el panel de administración el ${hoy}.
   ${productos.length} productos. Para cambiarlos, importá un Excel
   nuevo desde /admin/panel.php en lugar de editar a mano. */
FB.productos = [
${productos.map(aLinea).join(',\n\n')}
];
${MARCA_FIN}`;

    return textoOriginal.slice(0, i) + bloque + textoOriginal.slice(j + MARCA_FIN.length);
  }

  /* ---------------------------------------------------------- */
  /* Plantilla en blanco                                         */
  /* ---------------------------------------------------------- */
  function plantilla() {
    /* Va el catálogo completo, no una muestra: la idea es que el
       local edite precios sobre lo que ya tiene y vuelva a subirlo. */
    const ejemplo = (FB.productos || []).map((p) => ({
      id: p.id, nombre: p.nombre, marca: p.marca || '', categoria: p.categoria,
      sub: p.sub || '', tipo: p.tipo, img: p.img || '',
      destacado: p.destacado ? 'si' : '', etiqueta: p.etiqueta || '',
      antes: p.antes || '', semana: p.semana ? 'si' : '',
      precio_100g: (p.precios || {}).g100 || '', precio_media: (p.precios || {}).media || '',
      precio_kg: (p.precios || {}).kg || '', precio_u1: (p.precios || {}).u1 || '',
      precio_u2: (p.precios || {}).u2 || '', precio_u6: (p.precios || {}).u6 || ''
    }));

    const libro = XLSX.utils.book_new();
    const hoja = XLSX.utils.json_to_sheet(ejemplo);
    hoja['!cols'] = [{ wch: 7 }, { wch: 34 }, { wch: 14 }, { wch: 13 }, { wch: 13 }, { wch: 9 },
                     { wch: 20 }, { wch: 10 }, { wch: 14 }, { wch: 9 }, { wch: 8 },
                     { wch: 12 }, { wch: 13 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 11 }];
    XLSX.utils.book_append_sheet(libro, hoja, 'Productos');

    /* Segunda hoja con los valores admitidos, para no tener que
       recordarlos ni adivinarlos. */
    const ayuda = [{ columna: 'categoria', 'valores admitidos': FB.categorias.map((c) => c.id).join(', ') },
                   { columna: 'tipo', 'valores admitidos': 'fiambre (se vende por peso) | unidad' },
                   { columna: 'destacado / semana', 'valores admitidos': 'si · dejar vacío para no' },
                   { columna: 'precio_100g / media / kg', 'valores admitidos': 'solo para tipo fiambre' },
                   { columna: 'precio_u1 / u2 / u6', 'valores admitidos': 'solo para tipo unidad' },
                   { columna: 'antes', 'valores admitidos': 'precio anterior; tiene que ser mayor al vigente' }];
    FB.categorias.forEach((c) => {
      if (c.subs && c.subs.length) {
        ayuda.push({ columna: 'sub de ' + c.id, 'valores admitidos': c.subs.map((s) => s.id).join(', ') });
      }
    });
    const hojaAyuda = XLSX.utils.json_to_sheet(ayuda);
    hojaAyuda['!cols'] = [{ wch: 26 }, { wch: 90 }];
    XLSX.utils.book_append_sheet(libro, hojaAyuda, 'Valores admitidos');
    return libro;
  }


  /* ---------------------------------------------------------- */
  /* Plantilla con formato                                       */
  /*                                                             */
  /* La librería que lee los Excel (SheetJS, edición libre) no    */
  /* puede escribir colores, listas desplegables ni tablas. Para  */
  /* eso se usa ExcelJS, que se carga recién al apretar el botón: */
  /* quien no baja la plantilla no paga su peso.                  */
  /*                                                             */
  /* Lo que se lee al subir el archivo sigue siendo SheetJS y la  */
  /* hoja "Productos" tiene el encabezado en la fila 1, como     */
  /* siempre: cambió el aspecto, no el formato.                   */
  /* ---------------------------------------------------------- */

  /* Los cinco grupos de columnas. Cada uno lleva un color de la
     marca; todos dan más de 4,5:1 con el texto blanco del título. */
  const GRUPOS = {
    producto:  { color: '1A1625', nombre: 'Producto',          detalle: 'Código, Nombre y Marca' },
    ubicacion: { color: '4A2E56', nombre: 'Dónde va',          detalle: 'Categoría, Subcategoría y Tipo' },
    peso:      { color: '8A5A00', nombre: 'Precios por peso',  detalle: '100 g, media barra y kg: solo para los de tipo fiambre' },
    unidad:    { color: '1F6B3A', nombre: 'Precios por unidad', detalle: '1 unidad, llevando 2 y llevando 6: solo para los de tipo unidad' },
    vitrina:   { color: '5A5266', nombre: 'Oferta y vitrina',  detalle: 'Precio anterior, oferta de la semana, destacado, etiqueta y foto' }
  };

  /* El orden de las columnas es el de trabajo: primero quién es y
     dónde va, enseguida los precios (que es lo que más se edita) y al
     final lo que adorna. Cada título tiene que ser uno de los alias
     de COLUMNAS: por eso "Precio media barra" y no "Media". */
  const COLS_PLANTILLA = [
    { titulo: 'Código',              grupo: 'producto',  ancho: 10, alinea: 'center', valor: (p) => p.id },
    { titulo: 'Nombre',              grupo: 'producto',  ancho: 38, alinea: 'left',   valor: (p) => p.nombre },
    { titulo: 'Marca',               grupo: 'producto',  ancho: 20, alinea: 'left',   valor: (p) => p.marca },
    { titulo: 'Categoría',           grupo: 'ubicacion', ancho: 14, alinea: 'center', valor: (p) => p.categoria },
    { titulo: 'Subcategoría',        grupo: 'ubicacion', ancho: 16, alinea: 'center', valor: (p) => p.sub },
    { titulo: 'Tipo',                grupo: 'ubicacion', ancho: 10, alinea: 'center', valor: (p) => p.tipo },
    { titulo: 'Precio 100 g',        grupo: 'peso',      ancho: 13, alinea: 'right',  precio: true, valor: (p) => (p.precios || {}).g100 },
    { titulo: 'Precio media barra',  grupo: 'peso',      ancho: 15, alinea: 'right',  precio: true, valor: (p) => (p.precios || {}).media },
    { titulo: 'Precio kg',           grupo: 'peso',      ancho: 12, alinea: 'right',  precio: true, valor: (p) => (p.precios || {}).kg },
    { titulo: 'Precio 1 unidad',     grupo: 'unidad',    ancho: 14, alinea: 'right',  precio: true, valor: (p) => (p.precios || {}).u1 },
    { titulo: 'Precio llevando 2',   grupo: 'unidad',    ancho: 15, alinea: 'right',  precio: true, valor: (p) => (p.precios || {}).u2 },
    { titulo: 'Precio llevando 6',   grupo: 'unidad',    ancho: 15, alinea: 'right',  precio: true, valor: (p) => (p.precios || {}).u6 },
    { titulo: 'Precio anterior',     grupo: 'vitrina',   ancho: 14, alinea: 'right',  precio: true, valor: (p) => p.antes },
    { titulo: 'Oferta de la semana', grupo: 'vitrina',   ancho: 13, alinea: 'center', valor: (p) => (p.semana ? 'si' : '') },
    { titulo: 'Destacado',           grupo: 'vitrina',   ancho: 12, alinea: 'center', valor: (p) => (p.destacado ? 'si' : '') },
    { titulo: 'Etiqueta',            grupo: 'vitrina',   ancho: 17, alinea: 'left',   valor: (p) => p.etiqueta },
    { titulo: 'Foto',                grupo: 'vitrina',   ancho: 30, alinea: 'left',   valor: (p) => p.img }
  ];

  const LETRA = (n) => String.fromCharCode(65 + n);            /* 0 → A (alcanza: son 17) */
  const FILA_TOPE = 1000;      /* hasta dónde valen las listas y los avisos de color */
  const argb = (hex) => 'FF' + hex;

  /* Arma el libro. Recibe ExcelJS por parámetro para no depender de
     que esté cargado como global. */
  function armarLibro(ExcelJS) {
    const cats = FB.categorias || [];
    const orden = new Map(cats.map((c, i) => [c.id, i]));
    /* Por categoría, y adentro el orden que ya tenían: así los
       fiambres quedan juntos, los quesos juntos, y es más fácil
       encontrar un producto que en una lista mezclada. */
    const productos = (FB.productos || []).map((p, i) => ({ p, i }))
      .sort((a, b) => (orden.get(a.p.categoria) - orden.get(b.p.categoria)) || (a.i - b.i))
      .map((x) => x.p);

    const libro = new ExcelJS.Workbook();
    libro.creator = 'Fiambrería 4 Quesos';
    libro.title = 'Catálogo de productos';
    libro.created = new Date();

    /* ---------- hoja 1: Productos ---------- */
    const hoja = libro.addWorksheet('Productos', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 1, showGridLines: false }],
      properties: { tabColor: { argb: argb('4A2E56') } },
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
                   printTitlesRow: '1:1', margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 } }
    });

    /* Tabla de Excel de verdad (no solo celdas con color): con ella, al
       escribir debajo de la última fila la tabla se agranda sola y
       arrastra el formato, los desplegables y los avisos. */
    hoja.addTable({
      name: 'TablaProductos',
      ref: 'A1',
      headerRow: true,
      totalsRow: false,
      style: { theme: 'TableStyleLight1', showRowStripes: true },
      columns: COLS_PLANTILLA.map((c) => ({ name: c.titulo, filterButton: true })),
      rows: productos.map((p) => COLS_PLANTILLA.map((c) => {
        const v = c.valor(p);
        return v === undefined || v === null || v === '' ? null : v;
      }))
    });

    COLS_PLANTILLA.forEach((c, i) => { hoja.getColumn(i + 1).width = c.ancho; });

    const encabezado = hoja.getRow(1);
    encabezado.height = 36;
    COLS_PLANTILLA.forEach((c, i) => {
      const celda = encabezado.getCell(i + 1);
      celda.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
      celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(GRUPOS[c.grupo].color) } };
      celda.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      celda.border = { left: { style: 'thin', color: { argb: 'FFFFFFFF' } }, right: { style: 'thin', color: { argb: 'FFFFFFFF' } } };
    });

    /* El grupo se nota también en el cuerpo: una línea más marcada a la
       izquierda de la primera columna de cada grupo. */
    const inicioGrupo = new Set();
    COLS_PLANTILLA.forEach((c, i) => { if (i > 0 && COLS_PLANTILLA[i - 1].grupo !== c.grupo) inicioGrupo.add(i); });

    for (let f = 2; f <= productos.length + 1; f++) {
      const fila = hoja.getRow(f);
      fila.height = 21;
      COLS_PLANTILLA.forEach((c, i) => {
        const celda = fila.getCell(i + 1);
        celda.font = { name: 'Calibri', size: 11, color: { argb: argb('2B2436') } };
        celda.alignment = { vertical: 'middle', horizontal: c.alinea, indent: c.alinea === 'center' ? 0 : 1 };
        celda.border = {
          bottom: { style: 'thin', color: { argb: argb('EBE3D7') } },
          left: inicioGrupo.has(i) ? { style: 'medium', color: { argb: argb('D8CEC0') } } : undefined
        };
        if (c.precio) celda.numFmt = '"$" #,##0';
      });
    }

    /* ---------- listas desplegables y ayudas al escribir ---------- */
    const L = (n, a, b) => `${LETRA(n)}${a}:${LETRA(n)}${b}`;
    const hasta = FILA_TOPE;
    const col = (titulo) => COLS_PLANTILLA.findIndex((c) => c.titulo === titulo);
    const dv = (titulo, def) => hoja.dataValidations.add(L(col(titulo), 2, hasta), Object.assign({ allowBlank: true, showInputMessage: true }, def));

    dv('Código', { type: 'textLength', operator: 'greaterThanOrEqual', formulae: [0],
      promptTitle: 'Código', prompt: 'En los productos nuevos dejalo vacío: el panel le pone uno. No lo cambies en los que ya existen.' });
    dv('Categoría', { type: 'list', formulae: [`Listas!$A$2:$A$${cats.length + 1}`], showErrorMessage: true, errorStyle: 'stop',
      errorTitle: 'Categoría', error: 'Elegí una de la lista. Las categorías nuevas no se crean desde acá.',
      promptTitle: 'Categoría', prompt: 'Elegí el rubro de la lista.' });
    dv('Subcategoría', { type: 'list', formulae: [`INDIRECT($${LETRA(col('Categoría'))}2)`], showErrorMessage: false,
      promptTitle: 'Subcategoría', prompt: 'Opcional. La lista cambia según la categoría; algunas no tienen subcategorías.' });
    dv('Tipo', { type: 'list', formulae: ['"fiambre,unidad"'], showErrorMessage: true, errorStyle: 'stop',
      errorTitle: 'Tipo', error: 'Tiene que ser fiambre (se vende por peso) o unidad.',
      promptTitle: 'Tipo', prompt: 'fiambre: se vende por peso (100 g, media barra, kg). unidad: se vende por pieza (1, llevando 2, llevando 6).' });
    COLS_PLANTILLA.filter((c) => c.precio).forEach((c) => {
      const antes = c.titulo === 'Precio anterior';
      dv(c.titulo, { type: 'decimal', operator: 'greaterThan', formulae: [0], showErrorMessage: true, errorStyle: 'stop',
        errorTitle: 'Precio', error: 'Escribí solo el número, sin $ ni puntos, y mayor que cero. Ejemplo: 13900.',
        promptTitle: c.titulo,
        prompt: antes ? 'Solo si es una oferta: lo que costaba antes. Tiene que ser mayor que el precio actual.'
                      : 'Solo el número, sin $ ni puntos. Ejemplo: 13900.' });
    });
    ['Oferta de la semana', 'Destacado'].forEach((t) => dv(t, { type: 'list', formulae: ['"si"'],
      showErrorMessage: true, errorStyle: 'warning', errorTitle: t, error: 'Se completa con "si". Para que no, dejalo vacío.',
      promptTitle: t, prompt: t === 'Destacado' ? 'Escribí si para que salga en "Los más pedidos". Vacío = no.'
                                               : 'Escribí si para que salga en "Ofertas de la semana". Hace falta el Precio anterior.' }));
    dv('Etiqueta', { type: 'textLength', operator: 'greaterThanOrEqual', formulae: [0],
      promptTitle: 'Etiqueta', prompt: 'Opcional. El cartelito corto de la foto: Nuevo, Oferta, Más vendido…' });
    dv('Foto', { type: 'textLength', operator: 'greaterThanOrEqual', formulae: [0],
      promptTitle: 'Foto', prompt: 'El nombre del archivo, como está en assets/imagenes/productos/ (ej. jamon_cocido_lario.webp). Sin foto: vacío.' });

    /* ---------- avisos de color ---------- */
    const T = LETRA(col('Tipo')), N = LETRA(col('Nombre'));
    const rango = (a, b) => `${LETRA(col(a))}2:${LETRA(col(b))}${hasta}`;
    const gris = { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: argb('F2EEE8') } }, font: { color: { argb: argb('B5ADBF') } } };
    const rojo = { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: argb('FBE9EB') } } };
    const regla = (ref, formula, style, prioridad) =>
      hoja.addConditionalFormatting({ ref, rules: [{ type: 'expression', formulae: [formula], style, priority: prioridad }] });

    /* Lo que no corresponde al tipo se apaga: a un fiambre no se le
       cargan precios por unidad. */
    regla(rango('Precio 1 unidad', 'Precio llevando 6'), `$${T}2="fiambre"`, gris, 1);
    regla(rango('Precio 100 g', 'Precio kg'),            `$${T}2="unidad"`,  gris, 2);
    /* Y lo que corresponde y falta se marca en rojo, antes de subir. */
    regla(rango('Precio 100 g', 'Precio kg'),
          `AND($${N}2<>"",$${T}2="fiambre",${LETRA(col('Precio 100 g'))}2="")`, rojo, 3);
    regla(rango('Precio 1 unidad', 'Precio llevando 6'),
          `AND($${N}2<>"",$${T}2="unidad",${LETRA(col('Precio 1 unidad'))}2="")`, rojo, 4);
    const P = LETRA(col('Precio anterior'));
    regla(rango('Precio anterior', 'Precio anterior'),
          `AND(${P}2<>"",${P}2<=IF($${T}2="fiambre",$${LETRA(col('Precio 100 g'))}2,$${LETRA(col('Precio 1 unidad'))}2))`, rojo, 5);

    /* ---------- hoja 2: cómo se usa ---------- */
    const guia = libro.addWorksheet('Cómo se usa', {
      views: [{ showGridLines: false }],
      properties: { tabColor: { argb: argb('A07515') } },
      pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });
    guia.getColumn(1).width = 3;
    guia.getColumn(2).width = 112;

    let r = 1;
    const texto = (t, o = {}) => {
      const c = guia.getCell(r, 2);
      c.value = t;
      c.font = Object.assign({ name: 'Calibri', size: 11, color: { argb: argb('2B2436') } }, o.font || {});
      c.alignment = { vertical: 'middle', wrapText: true, indent: o.indent || 0 };
      if (o.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(o.fill) } };
      if (o.alto) guia.getRow(r).height = o.alto;
      r++;
    };
    const hueco = () => { guia.getRow(r).height = 8; r++; };
    const seccion = (t) => { hueco(); texto(t, { fill: '4A2E56', alto: 26, indent: 1, font: { bold: true, size: 12, color: { argb: 'FFFFFFFF' } } }); hueco(); };

    texto('Planilla de productos', { alto: 34, font: { name: 'Cambria', size: 22, bold: true, color: { argb: argb('4A2E56') } } });
    texto(`Fiambrería 4 Quesos · ${productos.length} productos · generada el ${new Date().toLocaleDateString('es-AR')}`,
          { font: { size: 10, color: { argb: argb('5A5266') } } });

    seccion('Cambiar un precio');
    texto('Escribí el precio nuevo en la celda de la hoja Productos. Solo el número, sin $ ni puntos: 13900.', { indent: 1 });

    seccion('Agregar un producto');
    [ '1.  En la hoja Productos, bajá hasta la última fila.',
      '2.  Escribí en la primera fila vacía, justo debajo del último producto. La tabla se agranda sola y trae los desplegables.',
      '3.  Completá Nombre, Categoría y Tipo. El Código dejalo vacío: el panel le pone uno.',
      '4.  Si es un fiambre, cargá los tres precios por peso (100 g, media barra y kg). Si es de unidad, los tres por unidad. Las celdas en gris no se completan.',
      '5.  Si te falta un precio, la celda se pone en rojo. Opcional: marca, subcategoría, etiqueta, foto y destacado.'
    ].forEach((t) => texto(t, { indent: 1 }));

    seccion('Sacar un producto');
    texto('Borrá la fila entera: clic derecho sobre ella, Eliminar, Filas de la tabla. El panel te va a avisar que ese producto "ya no figura", y recién deja de verse en el sitio cuando confirmes.', { indent: 1 });

    seccion('Poner un producto en oferta');
    texto('Completá el Precio anterior (tiene que ser mayor que el precio actual). Si además querés que salga en "Ofertas de la semana", escribí si en esa columna.', { indent: 1 });

    seccion('Qué significan los colores de los títulos');
    Object.values(GRUPOS).forEach((g) => texto(`${g.nombre}  ·  ${g.detalle}`, { fill: g.color, alto: 22, indent: 1, font: { bold: true, color: { argb: 'FFFFFFFF' } } }));

    seccion('Categorías y subcategorías que existen');
    cats.forEach((c) => texto(`${c.id}   →   ${(c.subs && c.subs.length) ? c.subs.map((s) => s.id).join(', ') : '(sin subcategorías)'}`, { indent: 1 }));
    hueco();
    texto('Las categorías y subcategorías nuevas no se crean desde el Excel: se agregan en el sitio.', { indent: 1, font: { italics: true, color: { argb: argb('5A5266') } } });

    seccion('Cuando termines');
    texto('Guardá el archivo, volvé al panel y subilo en el paso 2. El panel te muestra qué cambia antes de tocar nada.', { indent: 1 });

    /* ---------- hoja 3 (oculta): las listas de los desplegables ---------- */
    const listas = libro.addWorksheet('Listas', { state: 'hidden' });
    listas.getCell('A1').value = 'categoria';
    cats.forEach((c, i) => { listas.getCell(i + 2, 1).value = c.id; });
    let colSub = 3;                                  /* C en adelante; B queda vacía a propósito */
    cats.forEach((c) => {
      if (c.subs && c.subs.length) {
        const letra = LETRA(colSub - 1);
        listas.getCell(1, colSub).value = c.id;
        c.subs.forEach((s, k) => { listas.getCell(k + 2, colSub).value = s.id; });
        libro.definedNames.add(`Listas!$${letra}$2:$${letra}$${c.subs.length + 1}`, c.id);
        colSub++;
      } else {
        /* Sin subcategorías: el nombre apunta a una celda vacía, así
           el desplegable queda vacío y no da error. */
        libro.definedNames.add('Listas!$B$2:$B$2', c.id);
      }
    });

    return libro;
  }

  function cargarExcelJS() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    return new Promise((resuelve, falla) => {
      const s = document.createElement('script');
      s.src = FB.ruta('assets/js/vendor/exceljs.min.js');
      s.onload = () => (window.ExcelJS ? resuelve(window.ExcelJS) : falla(new Error('ExcelJS no quedó disponible')));
      s.onerror = () => falla(new Error('no pude cargar assets/js/vendor/exceljs.min.js'));
      document.head.appendChild(s);
    });
  }

  /* Devuelve el contenido del .xlsx listo para descargar. */
  async function plantillaXlsx() {
    const ExcelJS = await cargarExcelJS();
    return armarLibro(ExcelJS).xlsx.writeBuffer();
  }

  FB.importador = { mapearColumnas, validar, asignarIds, comparar, generarArchivo, plantilla, plantillaXlsx, armarLibro, plano, aNumero };
})();
