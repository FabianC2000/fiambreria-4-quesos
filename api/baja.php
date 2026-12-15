<?php
declare(strict_types=1);
require_once __DIR__ . '/auth.php';

/* Baja de ofertas desde el enlace de un correo.

     GET   ?c=<cliente>&t=<firma>   dice si el enlace sirve y si la
                                    persona sigue recibiendo ofertas
     POST  { c, t }                 retira el consentimiento de ofertas

   No pide sesión: quien quiere dejar de recibir publicidad no tiene
   por qué acordarse de cómo entrar. Lo que lo identifica es la firma
   del enlace (ver fb_firma_baja en auth.php).

   Tampoco pide CSRF, y es a propósito: el CSRF protege de que otro
   sitio haga actuar a una persona con SU sesión, y acá no hay sesión.
   Lo único que esta ruta puede hacer es retirar un consentimiento,
   nunca otorgarlo; y para pedirla hace falta una firma que solo se
   consigue con el correo.

   A quien trae un enlace malo se le contesta lo mismo que si la
   cuenta no existiera: así no se puede averiguar quién es cliente
   probando números. */

$metodo = $_SERVER['REQUEST_METHOD'] ?? 'GET';

try {
    if ($metodo === 'POST') {
        $d = fb_entrada();
        $id = (int) ($d['c'] ?? 0);
        $firma = (string) ($d['t'] ?? '');
    } elseif ($metodo === 'GET') {
        $id = (int) ($_GET['c'] ?? 0);
        $firma = (string) ($_GET['t'] ?? '');
    } else {
        fb_morir(405, 'Este endpoint solo acepta GET y POST.');
    }

    $malo = ['ok' => false, 'valido' => false,
             'error' => 'Este enlace no sirve. Si lo copiaste a mano, fijate que esté completo.'];

    if (!fb_firma_baja_valida($id, $firma)) {
        fb_json($malo, 404);
    }

    $db = fb_db();
    $st = $db->prepare('SELECT id, correo FROM clientes WHERE id = ? AND activo = 1');
    $st->execute([$id]);
    $cliente = $st->fetch();
    if (!$cliente) {
        fb_json($malo, 404);
    }

    $suscripto = fb_consentimiento_vigente($db, $id, 'ofertas');

    if ($metodo === 'GET') {
        fb_json(['ok' => true, 'valido' => true,
                 'correo' => fb_correo_tapado($cliente['correo']),
                 'suscripto' => $suscripto]);
    }

    /* Solo se agrega la fila si hacía falta. Apretar el botón dos
       veces, o abrir el enlace de dos correos distintos, no tiene
       que llenar el registro de bajas repetidas. */
    if ($suscripto) {
        fb_registrar_consentimiento($db, $id, 'ofertas', false);
    }
    fb_json(['ok' => true, 'valido' => true, 'estaba_suscripto' => $suscripto,
             'mensaje' => 'Listo. No te vamos a mandar más ofertas.']);

} catch (Throwable $e) {
    $c = fb_config();
    fb_morir(500, 'No pude procesar la baja.' . (!empty($c['depurar']) ? ' ' . $e->getMessage() : ''));
}
