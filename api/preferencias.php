<?php
declare(strict_types=1);
require_once __DIR__ . '/auth.php';

/* Preferencias de la cuenta: por ahora, recibir o no ofertas.

     GET   cómo está hoy
     POST  { csrf, ofertas: true|false }   lo cambia

   A diferencia de baja.php, esta ruta sí pide sesión y CSRF: acá se
   puede también OTORGAR el consentimiento, y eso solo vale si lo hace
   la persona dentro de su cuenta.

   Cada cambio agrega una fila a 'consentimientos', con la fecha y la
   versión del texto vigente; no se actualiza ninguna. Si se tilda y se
   destilda tres veces, quedan tres filas, que es justo lo que dice la
   verdad de lo que pasó. Cambiar a lo mismo que ya estaba no escribe
   nada. */

$metodo = $_SERVER['REQUEST_METHOD'] ?? 'GET';

try {
    $db = fb_db();
    $cliente = fb_exigir_cliente();
    $id = (int) $cliente['id'];

    if ($metodo === 'POST') {
        $d = fb_entrada();
        fb_exigir_csrf($d);

        /* Estricto: tiene que venir un booleano. Un "false" escrito como
           texto, o un campo ausente, no se interpreta como "no quiero":
           un consentimiento no se infiere, se registra. */
        if (!array_key_exists('ofertas', $d) || !is_bool($d['ofertas'])) {
            fb_json(['ok' => false, 'error' => 'No entendí si querés recibir ofertas o no.'], 422);
        }

        $quiere = $d['ofertas'];
        $hoy = fb_consentimiento_vigente($db, $id, 'ofertas');
        if ($quiere !== $hoy) {
            fb_registrar_consentimiento($db, $id, 'ofertas', $quiere);
        }

        fb_json(['ok' => true, 'ofertas' => $quiere,
                 'mensaje' => $quiere
                    ? 'Listo. Vas a recibir las ofertas por correo.'
                    : 'Listo. No te vamos a mandar ofertas.']);
    }

    if ($metodo !== 'GET') {
        fb_morir(405, 'Este endpoint solo acepta GET y POST.');
    }
    fb_json(['ok' => true, 'ofertas' => fb_consentimiento_vigente($db, $id, 'ofertas')]);

} catch (Throwable $e) {
    $c = fb_config();
    fb_morir(500, 'No pude procesar las preferencias.' . (!empty($c['depurar']) ? ' ' . $e->getMessage() : ''));
}
