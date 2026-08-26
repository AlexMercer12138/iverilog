module interleaved_output;
  initial begin
    $display("stdout-1");
    $fdisplay(32'h80000002, "stderr-1");
    $display("stdout-2");
    $fdisplay(32'h80000002, "stderr-2");
  end
endmodule
