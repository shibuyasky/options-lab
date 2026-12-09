import type {PoolClient} from 'pg';
import type {AccountState, MarketDataProvider} from '../types.ts';
import {checkCollateral, RiskBlock} from '../risk.ts';
import {evaluateContract, rankContracts} from '../strategies.ts';
import type {ScanContext, StrategyDefinition} from '../strategies.ts';

export function scanOpportunities(definition:StrategyDefinition, market:MarketDataProvider, ticker:string,
  account:AccountState, context:Omit<ScanContext,'events'>, quantity = 1) {
  const events = market.events(ticker);
  return rankContracts(definition, market.chain(ticker).flatMap(quote => {
    try {
      checkCollateral(quote,quantity,account);
      return [evaluateContract(definition,quote,{...context,events},account.holdings[ticker]?.originalCostBasis ?? undefined)];
    } catch (error) {
      if (!(error instanceof RiskBlock)) throw error;
      return [];
    }
  }));
}

export async function opportunities(c:PoolClient,u:{id:string},method:string,path:string):Promise<unknown> {
  if (method === 'GET' && path === 'opportunities/list') {
    return (await c.query('SELECT id,strategy_id,version,ticket,expires_at FROM opportunities WHERE user_id=$1 ORDER BY expires_at DESC LIMIT 100',[u.id])).rows;
  }
  return null;
}
