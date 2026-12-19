import React, { useState } from 'react';
import { useElementSize, useMergedRef } from '@mantine/hooks';
import { UnstyledButton } from '@mantine/core';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faDoorOpen } from '@fortawesome/free-solid-svg-icons';
import classNames from 'classnames';
import type { FloorPlanPoint } from '../../api/types';
import styles from './floor-plan.module.css';

const RIGHT_PADDING = 18;

interface PhoneScrollerProps {
  toolbar: React.ReactNode;
  contentWidth: number;
  problems: { left: number; top: number }[];
  children: React.ReactNode;
}

export default function PhoneScroller({ toolbar, contentWidth, problems, children }: PhoneScrollerProps) {
  const { ref, width: viewWidth } = useElementSize<HTMLDivElement>();
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const scrollerRef = useMergedRef(ref, setScroller);
  const [scrollLeft, setScrollLeft] = useState(0);
  const scrollRange = Math.max(contentWidth + RIGHT_PADDING - viewWidth, 0);
  const scrollTo = (left: number) => scroller?.scrollTo({ left: left - viewWidth / 2, behavior: 'smooth' });
  const offScreen = problems.flatMap<{ left: number; top: number; edge: 'left' | 'right' }>((problem) => {
    if (problem.left < scrollLeft) {
      return [{ ...problem, edge: 'left' }];
    }

    if (problem.left > scrollLeft + viewWidth) {
      return [{ ...problem, edge: 'right' }];
    }

    return [];
  });

  return (
    <div className={styles.phone}>
      <div className={styles.toolbar}>
        {toolbar || <span />}
        <div className={styles.pageDots} aria-hidden="true">
          <i className={classNames(scrollLeft <= scrollRange / 2 && styles.pageDotActive)} />
          <i className={classNames(scrollLeft > scrollRange / 2 && styles.pageDotActive)} />
        </div>
      </div>
      <div className={styles.phoneViewport}>
        <div ref={scrollerRef} className={styles.phoneScroller} onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}>
          <div style={{ width: contentWidth + RIGHT_PADDING }}>{children}</div>
        </div>
        {scrollLeft > 0 && <div className={classNames(styles.fade, styles.fadeLeft)} />}
        {scrollLeft < scrollRange - 1 && <div className={classNames(styles.fade, styles.fadeRight)} />}
        {offScreen.map((problem) => (
          <UnstyledButton
            key={`${problem.left}-${problem.top}`}
            className={classNames(styles.offScreenProblem, styles[problem.edge])}
            style={{ top: problem.top }}
            onClick={() => scrollTo(problem.left)}
            aria-label="Show the open door"
          >
            <FontAwesomeIcon icon={faDoorOpen} />
          </UnstyledButton>
        ))}
      </div>
    </div>
  );
}

export function toProblemPixels(points: FloorPlanPoint[], viewBox: [number, number, number, number], scale: number) {
  return points.map(([x, y]) => ({ left: (x - viewBox[0]) * scale, top: (y - viewBox[1]) * scale }));
}
