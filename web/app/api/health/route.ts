import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { sql } from 'drizzle-orm';

export async function GET() {
  try {
    await db.execute(sql`SELECT 1 as connected`);

    return NextResponse.json({
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    // Mensagem do driver fica SÓ no log do servidor — expor error.message numa
    // rota pública vazava detalhes do banco (host interno, versão, connection
    // string em alguns drivers).
    console.error('[health] falha na checagem do banco:', error);
    return NextResponse.json(
      {
        status: 'error',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      },
      { status: 500 },
    );
  }
}
