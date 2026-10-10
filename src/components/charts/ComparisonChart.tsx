/**
 * ComparisonChart - 情境比較圖表
 * 使用 Recharts 繪製「現在出售」vs「持有出租」的累積報酬比較圖
 */

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import type { AnalysisResult } from '../../types';
import { sellNowTrajectory } from '../../utils/calculator';

interface ComparisonChartProps {
  result: AnalysisResult | null;
  holdingYears: number;
  alternativeInvestmentReturn: number; // 替代投資報酬率（%）：fallback 分支的再投資複利率
}

interface ChartDataPoint {
  year: number;
  sellNow: number;
  holdAndRent: number;
}

export function ComparisonChart({
  result,
  holdingYears,
  alternativeInvestmentReturn,
}: ComparisonChartProps) {
  if (!result) {
    return null;
  }

  // 生成每年的數據點
  const chartData: ChartDataPoint[] = generateChartData(
    result,
    holdingYears,
    alternativeInvestmentReturn
  );

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
      <h3 className="text-lg font-semibold text-gray-900 mb-4">
        📈 累積報酬比較
      </h3>
      
      <div className="h-80">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={chartData}
            margin={{ top: 10, right: 30, left: 10, bottom: 10 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
            <XAxis
              dataKey="year"
              tickFormatter={(value) => `第${value}年`}
              stroke="#666"
              fontSize={12}
            />
            <YAxis
              tickFormatter={(value) => `${value}萬`}
              stroke="#666"
              fontSize={12}
            />
            <Tooltip
              labelFormatter={(label) => `第 ${label} 年`}
              contentStyle={{
                backgroundColor: 'white',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
              }}
            />
            <Legend
              formatter={(value) => (value === 'sellNow' ? '現在出售（再投資）' : '持有出租')}
            />
            
            {/* 損益兩平線 */}
            {result.breakEvenYears !== null && (
              <ReferenceLine
                x={Math.round(result.breakEvenYears)}
                stroke="#9ca3af"
                strokeDasharray="5 5"
                label={{
                  value: '損益兩平',
                  position: 'top',
                  fill: '#6b7280',
                  fontSize: 12,
                }}
              />
            )}
            
            <Line
              type="monotone"
              dataKey="sellNow"
              stroke="#f97316"
              strokeWidth={2}
              dot={{ fill: '#f97316', strokeWidth: 2, r: 4 }}
              activeDot={{ r: 6, fill: '#f97316' }}
              name="sellNow"
            />
            <Line
              type="monotone"
              dataKey="holdAndRent"
              stroke="#3b82f6"
              strokeWidth={2}
              dot={{ fill: '#3b82f6', strokeWidth: 2, r: 4 }}
              activeDot={{ r: 6, fill: '#3b82f6' }}
              name="holdAndRent"
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-4 pt-4 border-t border-gray-100">
        <div className="flex flex-wrap gap-4 text-sm text-gray-600">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-orange-500"></span>
            <span>現在出售：淨收入投入替代投資（如 ETF）的累積報酬</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-blue-500"></span>
            <span>持有出租：租金收入 - 持有成本 + 房價增值</span>
          </div>
        </div>
        {(result.sellNow.appliedLiquidityDiscountPct ?? 0) > 0 && (
          <p className="mt-2 text-xs text-amber-700">
            流動性折價已反映於兩條曲線（成交件數為流動性指標，非官方移轉棟數，非預測）。
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * 生成圖表數據點
 * 計算每年的累積報酬
 * 
 * 語意：圖表顯示「純報酬」（可正可負），與卡片的「總報酬」語意一致
 * - sellNow 線 = 純獲利 + 再投資報酬
 * - holdAndRent 線 = totalReturn（已扣除初始投入）
 */
function generateChartData(
  result: AnalysisResult,
  holdingYears: number,
  alternativeInvestmentReturn: number
): ChartDataPoint[] {
  const { sellNow, holdAndRent, yearlyProjections } = result;
  const data: ChartDataPoint[] = [];

  // 如果有詳細的年度預測，直接使用它（包含 year 0）
  // 此分支的 sellNowCumulative 已由 sellNowTrajectory 導出（calculator.ts）
  if (yearlyProjections && yearlyProjections.length > 0) {
    yearlyProjections.forEach((proj) => {
      data.push({
        year: proj.year,
        sellNow: proj.sellNowCumulative,
        holdAndRent: proj.holdAndRentCumulative,
      });
    });
  } else {
    // Fallback：沒有 yearlyProjections 時，仍走與主分支相同的 sellNowTrajectory
    // 公式（用 alternativeInvestmentReturn，不是 annualizedReturn），避免定義漂移。
    // 第 0 年：現在出售的純獲利（year 0 → pureProfit，與卡片一致）
    data.push({
      year: 0,
      sellNow: sellNowTrajectory(sellNow, 0, alternativeInvestmentReturn),
      holdAndRent: 0, // 持有尚未產生報酬
    });

    // ⚠️ LAST-RESORT 近似：持有線以「終值 ÷ 年數 × year」畫成直線，
    // 這是最後手段的粗略近似，不是真實的持有出租曲線（會掩蓋前期因交易成本/
    // 低權益造成的 J 型負報酬段）。真實曲線由主分支的 yearlyProjections
    // （generateYearlyProjections 逐年 calculateHoldAndRent）提供；
    // 本元件在 fallback 時僅有 AnalysisResult、沒有逐年重算所需的原始輸入，
    // 故僅在 yearlyProjections 為空時，才以此直線近似暫代。
    const holdAndRentYearlyReturn = holdAndRent.totalReturn / holdingYears;

    for (let year = 1; year <= holdingYears; year++) {
      data.push({
        year,
        sellNow: sellNowTrajectory(sellNow, year, alternativeInvestmentReturn),
        holdAndRent: holdAndRentYearlyReturn * year, // last-resort 直線近似（見上註）
      });
    }
  }

  return data;
}
