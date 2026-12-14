"""Tests del comando CLI `flask procesar-vencimientos-contratos`."""
from app.services import contrato_service


def test_procesar_vencimientos_cli_exitoso(app, monkeypatch):
    """Con errores=0 termina con exit_code 0 e imprime el resumen."""
    monkeypatch.setattr(
        contrato_service,
        "procesar_vencimientos_contratos",
        lambda dias_anticipacion=30: {
            "encontrados": 2,
            "enviados": 2,
            "errores": 0,
            "notificados": [10, 11],
        },
    )
    runner = app.test_cli_runner()

    resultado = runner.invoke(
        args=["procesar-vencimientos-contratos", "--dias", "30", "--fallar-con-errores"]
    )

    assert resultado.exit_code == 0
    assert "encontrados=2 enviados=2 errores=0" in resultado.output


def test_procesar_vencimientos_cli_con_errores_sin_flag_mantiene_compatibilidad(
    app, monkeypatch
):
    """Sin --fallar-con-errores conserva exit_code 0 aunque haya errores."""
    monkeypatch.setattr(
        contrato_service,
        "procesar_vencimientos_contratos",
        lambda dias_anticipacion=30: {
            "encontrados": 2,
            "enviados": 1,
            "errores": 1,
            "notificados": [10],
        },
    )
    runner = app.test_cli_runner()

    resultado = runner.invoke(args=["procesar-vencimientos-contratos", "--dias", "15"])

    assert resultado.exit_code == 0
    assert "encontrados=2 enviados=1 errores=1" in resultado.output


def test_procesar_vencimientos_cli_con_errores_y_flag_falla(app, monkeypatch):
    """Con --fallar-con-errores devuelve exit_code != 0 si algún envío falló."""
    monkeypatch.setattr(
        contrato_service,
        "procesar_vencimientos_contratos",
        lambda dias_anticipacion=30: {
            "encontrados": 2,
            "enviados": 0,
            "errores": 2,
            "notificados": [],
        },
    )
    runner = app.test_cli_runner()

    resultado = runner.invoke(
        args=["procesar-vencimientos-contratos", "--dias", "30", "--fallar-con-errores"]
    )

    assert resultado.exit_code != 0
    assert "encontrados=2 enviados=0 errores=2" in resultado.output
    assert "Fallaron 2 envío(s)" in resultado.output
